import { argv } from "node:process";
import { parseArgs, printHelp } from "./args.js";
import { loadUserConfig, userConfigPath } from "./config.js";
import { UsageError } from "./errors.js";
import { loadDotEnv, maskApiKey } from "./env.js";
import { buildImagesPayload, buildResponsesPayload } from "./payload.js";
import { requestJson, requestStream } from "./request.js";
import { responseSummary, saveImages, savePartialImages } from "./save.js";
import { describeSavedSetup, hasTerminal, runSetup } from "./setup.js";
export function buildRequest(options) {
    const baseUrl = options.baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/, "");
    const endpoint = options.endpoint === "images" && options.inputImage ? "edits" : options.endpoint;
    if (endpoint === "edits" && !options.inputImage) {
        throw new UsageError("--input-image is required with --endpoint edits");
    }
    if (endpoint === "responses" && !options.responsesModel.trim()) {
        throw new UsageError("--endpoint responses requires an explicit --responses-model; refusing to guess a text model. " +
            "The Responses route puts that text model in the top-level `model`, and image-only groups reject it. " +
            "Use the default images/edits route (gpt-image-2) instead.");
    }
    return {
        url: endpoint === "responses"
            ? `${baseUrl}/v1/responses`
            : `${baseUrl}/v1/images/${endpoint === "edits" ? "edits" : "generations"}`,
        payload: endpoint === "responses" ? buildResponsesPayload(options) : buildImagesPayload(options),
    };
}
async function ensureResponsesModelAvailable(options) {
    const model = options.responsesModel.trim();
    if (!model) {
        return;
    }
    if (/^gpt-5\.5($|-)/i.test(model)) {
        console.warn("warning: gpt-5.5 is retired on ChatGPT-sign-in upstreams. " +
            "Use the default images/edits route (gpt-image-2) unless this key's group still serves it.");
    }
    const baseUrl = options.baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/, "");
    try {
        const response = await fetch(`${baseUrl}/v1/models`, {
            headers: {
                Authorization: `Bearer ${options.apiKey}`,
                Accept: "application/json",
                "User-Agent": options.userAgent.trim(),
            },
            signal: AbortSignal.timeout(Math.min(options.timeout, 15) * 1000),
        });
        if (!response.ok) {
            return;
        }
        const body = (await response.json());
        const ids = (body.data ?? [])
            .map((item) => (typeof item.id === "string" ? item.id : ""))
            .filter((id) => Boolean(id));
        if (ids.length === 0 || ids.includes(model)) {
            return;
        }
        throw new UsageError(`Model "${model}" is not available to this API key. Available models: ${ids.slice(0, 12).join(", ")}. ` +
            "The Responses route is not usable for image-only groups; use the default images/edits route (gpt-image-2).");
    }
    catch (error) {
        if (error instanceof UsageError) {
            throw error;
        }
        // Best effort: /v1/models may be unavailable; keep the original request.
    }
}
export async function run(rawArgs = argv.slice(2)) {
    loadDotEnv();
    loadUserConfig();
    const options = parseArgs(rawArgs);
    const flags = {
        baseUrlProvided: rawArgs.includes("--base-url"),
        apiKeyProvided: rawArgs.includes("--api-key"),
    };
    if (options.help) {
        printHelp();
        return 0;
    }
    if (options.setup) {
        const result = await runSetup(options, flags);
        console.log(describeSavedSetup(result));
        return 0;
    }
    if (!options.apiKey && !options.dryRun) {
        if (!hasTerminal()) {
            throw new UsageError("Missing API key. Run `--setup`, set SUB2API_API_KEY, or pass --api-key. " +
                `User config path: ${userConfigPath()}`);
        }
        const result = await runSetup(options, flags);
        console.log(describeSavedSetup(result));
        options.apiKey = result.credentials.apiKey;
        options.baseUrl = result.credentials.baseUrl;
    }
    console.log(`sub2api URL: ${options.baseUrl.trim()}`);
    console.log(`API key: ${maskApiKey(options.apiKey)}`);
    if (!options.prompt) {
        throw new UsageError("prompt is required");
    }
    if (options.n <= 0) {
        throw new UsageError("--n must be greater than 0");
    }
    const { url, payload } = buildRequest(options);
    if (options.dryRun) {
        console.log(url);
        console.log(JSON.stringify(payload, null, 2));
        return 0;
    }
    if (!options.apiKey) {
        throw new UsageError("Missing API key. Set SUB2API_API_KEY or pass --api-key.");
    }
    console.log(`request: POST ${url}`);
    console.log(options.endpoint === "responses"
        ? `model: ${options.responsesModel} (image tool: ${options.imageModel})`
        : `model: ${options.imageModel}`);
    if (options.endpoint === "responses") {
        await ensureResponsesModelAvailable(options);
    }
    const response = options.stream
        ? await requestStream(url, options.apiKey, payload, options.timeout, options.userAgent.trim())
        : await requestJson(url, options.apiKey, payload, options.timeout, options.userAgent.trim());
    const prefix = options.prefix || `image-4k-${Math.floor(Date.now() / 1000)}`;
    const finalCount = saveImages(response, options.outputDir, prefix);
    if (finalCount > 0) {
        return 0;
    }
    const imageResponse = response;
    const partialCount = savePartialImages(imageResponse, options.outputDir, prefix);
    if (imageResponse._stream_incomplete) {
        console.error("Stream ended before the final image completion event. " +
            "Saved partial images only; they are not the final 4K result.");
    }
    console.error(JSON.stringify(responseSummary(imageResponse), null, 2));
    if (partialCount === 0) {
        console.error("No base64 image found in response.");
    }
    return 1;
}
