import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseArgs } from "./args.js";
import { buildRequest, run } from "./cli.js";
import { userConfigPath } from "./config.js";
import { maskApiKey } from "./env.js";
import { looksLikeApiKey, runSetup } from "./setup.js";
import { buildImagesPayload, buildResponsesPayload } from "./payload.js";
import { emptyImageResponse, parseSSEText, SSEImageParser } from "./sse.js";
import { iterB64Images, iterPartialB64Images, responseSummary } from "./save.js";

test("parseArgs defaults to non-streaming 4K images", () => {
  const options = parseArgs(["draw a sword immortal"]);
  assert.equal(options.prompt, "draw a sword immortal");
  assert.equal(options.endpoint, "images");
  assert.equal(options.size, "3840x2160");
  assert.equal(options.quality, "high");
  assert.equal(options.stream, false);
  assert.equal(options.partialImages, 1);
});

test("buildImagesPayload omits stream controls by default", () => {
  const options = parseArgs(["draw a cat", "--size", "2160x3840"]);
  const payload = buildImagesPayload(options);
  assert.equal(payload.model, "gpt-image-2");
  assert.equal(payload.size, "2160x3840");
  assert.equal(payload.stream, undefined);
  assert.equal(payload.partial_images, undefined);
  assert.equal(payload.response_format, "b64_json");
});

test("buildImagesPayload includes stream controls only when explicitly requested", () => {
  const options = parseArgs(["draw a cat", "--stream", "--partial-images", "2"]);
  const payload = buildImagesPayload(options);
  assert.equal(payload.stream, true);
  assert.equal(payload.partial_images, 2);
});

test("buildResponsesPayload includes image_generation tool and input image", () => {
  const options = parseArgs([
    "edit this",
    "--endpoint",
    "responses",
    "--responses-model",
    "gpt-5.4-mini",
    "--input-image",
    "https://example.com/input.png",
  ]);
  const payload = buildResponsesPayload(options);
  assert.equal(payload.model, "gpt-5.4-mini");
  assert.equal(payload.stream, false);
  assert.deepEqual(payload.tool_choice, { type: "image_generation" });
  const tools = payload.tools as Array<Record<string, unknown>>;
  assert.equal(tools[0].type, "image_generation");
  const input = payload.input as Array<{ content: Array<Record<string, string>> }>;
  assert.equal(input[0].content[1].type, "input_image");
  assert.equal(input[0].content[1].image_url, "https://example.com/input.png");
});

test("buildRequest selects images or responses URL", () => {
  const imageReq = buildRequest(parseArgs(["x", "--base-url", "https://your-sub2api.example.com/"]));
  assert.equal(imageReq.url, "https://your-sub2api.example.com/v1/images/generations");

  const responsesReq = buildRequest(parseArgs([
    "x", "--endpoint", "responses", "--responses-model", "gpt-5.4-mini",
    "--base-url", "https://your-sub2api.example.com/",
  ]));
  assert.equal(responsesReq.url, "https://your-sub2api.example.com/v1/responses");
});

test("responses route refuses to guess a text model", () => {
  assert.throws(
    () => buildRequest(parseArgs(["x", "--endpoint", "responses", "--base-url", "https://example.com"])),
    /requires an explicit --responses-model/,
  );
});

test("parseSSEText extracts final images API event", () => {
  const b64 = Buffer.from("final image").toString("base64");
  const response = parseSSEText(
    `event: image_generation.completed\n` +
      `data: {"type":"image_generation.completed","b64_json":"${b64}"}\n\n` +
      `data: [DONE]\n\n`,
  );
  assert.deepEqual([...iterB64Images(response)], [b64]);
});

test("parseSSEText extracts responses output item event", () => {
  const b64 = Buffer.from("responses image").toString("base64");
  const response = parseSSEText(
    `data: {"type":"response.output_item.done","item":{"type":"image_generation_call","result":"${b64}"}}\n\n`,
  );
  assert.deepEqual([...iterB64Images(response)], [b64]);
});

test("SSEImageParser preserves events across chunks", () => {
  const b64 = Buffer.from("partial").toString("base64");
  const response = emptyImageResponse();
  const parser = new SSEImageParser(response);
  parser.processLine("event: image_generation.partial_image");
  parser.processLine(`data: {"type":"image_generation.partial_image","partial_image_index":0,"b64_json":"${b64}"}`);
  parser.processLine("");
  assert.deepEqual([...iterPartialB64Images(response)], [b64]);
});

test("responseSummary reports final and partial counts", () => {
  const finalB64 = Buffer.from("final").toString("base64");
  const partialB64 = Buffer.from("partial").toString("base64");
  const summary = responseSummary({
    data: [{ b64_json: finalB64 }],
    partial_data: [{ b64_json: partialB64 }],
    output: [],
    _stream_incomplete: true,
    _stream_error: "closed",
  });
  assert.equal(summary.final_images, 1);
  assert.equal(summary.partial_images, 1);
  assert.equal(summary.stream_incomplete, true);
  assert.equal(summary.stream_error, "closed");
});

test("maskApiKey hides full secret", () => {
  assert.equal(maskApiKey("sk-1234567890abcdef"), "sk-123...cdef");
  assert.equal(maskApiKey("short"), "***");
});

test("user config path respects XDG_CONFIG_HOME and stays outside the skill", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  t.after(() => {
    if (previous === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = previous;
    }
  });
  assert.equal(userConfigPath(), join(dir, "sub2api-image", "config.env"));
});

test("setup saves credentials with owner-only permissions and no override of existing env", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-setup-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const previousXdg = process.env.XDG_CONFIG_HOME;
  const previousKey = process.env.SUB2API_API_KEY;
  const previousUrl = process.env.SUB2API_BASE_URL;
  process.env.XDG_CONFIG_HOME = dir;
  delete process.env.SUB2API_API_KEY;
  delete process.env.SUB2API_BASE_URL;
  t.after(() => {
    if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousXdg;
    if (previousKey === undefined) delete process.env.SUB2API_API_KEY;
    else process.env.SUB2API_API_KEY = previousKey;
    if (previousUrl === undefined) delete process.env.SUB2API_BASE_URL;
    else process.env.SUB2API_BASE_URL = previousUrl;
  });

  assert.equal(
    await run(["--setup", "--base-url", "https://sub2api.example.com/v1/", "--api-key", "sk-setup-123456789"]),
    0,
  );

  const path = join(dir, "sub2api-image", "config.env");
  const saved = readFileSync(path, "utf8");
  assert.match(saved, /^SUB2API_BASE_URL=https:\/\/sub2api\.example\.com\/v1$/m);
  assert.match(saved, /^SUB2API_API_KEY=sk-setup-123456789$/m);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(process.env.SUB2API_API_KEY, "sk-setup-123456789");
});

test("setup rejects malformed values before writing config", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-setup-bad-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const previousXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  t.after(() => {
    if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousXdg;
  });

  await assert.rejects(
    () => run(["--setup", "--base-url", "ftp://example.com", "--api-key", "sk-x"]),
    /无效的 SUB2API_BASE_URL/,
  );
  await assert.rejects(
    () => run(["--setup", "--base-url", "https://example.com", "--api-key", "   "]),
    /不能为空/,
  );
  assert.equal(existsSync(join(dir, "sub2api-image", "config.env")), false);
});

test("interactive setup confirms credentials and saves the selected model", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-setup-tty-"));
  const previousEnv = { ...process.env };
  process.env.XDG_CONFIG_HOME = dir;
  t.after(() => {
    for (const key of ["XDG_CONFIG_HOME", "SUB2API_IMAGE_MODEL", "SUB2API_API_KEY", "SUB2API_BASE_URL"]) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    rmSync(dir, { recursive: true, force: true });
  });

  const models = ["alpha", "beta", "beta"];
  let status = 200;
  const requests = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://tty.example.com/v1/models");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer sk-interactive-987654321");
    return new Response(JSON.stringify({ data: models.map(id => ({ id })) }), { status });
  });
  const setup = (answers: string[], preferred = "gpt-image-2") => runSetup(
    { ...parseArgs([]), imageModel: preferred },
    { baseUrlProvided: false, apiKeyProvided: false },
    {
      interactive: true,
      prompt: async (question, mask) => {
        if (question.startsWith("SUB2API_BASE_URL")) return "https://tty.example.com/v1/";
        if (mask) return "sk-interactive-987654321";
        const answer = answers.shift();
        assert.notEqual(answer, undefined, question);
        return answer!;
      },
    },
  );

  await assert.rejects(setup(["n"]), /已取消/);
  assert.equal(requests.mock.callCount(), 0);
  assert.equal(existsSync(userConfigPath()), false);
  assert.equal((await setup(["y", "3", "bad", "2"])).imageModel, "beta");
  assert.match(readFileSync(userConfigPath(), "utf8"), /^SUB2API_IMAGE_MODEL=beta$/m);
  assert.equal((await setup(["", ""])).imageModel, "alpha");
  assert.equal((await setup(["", ""], "beta")).imageModel, "beta");
  assert.equal((await setup(["", "0", "custom"])).imageModel, "custom");
  models.length = 0;
  assert.equal((await setup(["", "manual"])).imageModel, "manual");
  status = 403;
  assert.equal((await setup(["", ""], "saved-model")).imageModel, "saved-model");
});

test("looksLikeApiKey rejects short or whitespace-containing values", () => {
  assert.equal(looksLikeApiKey("sk-1234567890abcdef"), true);
  assert.equal(looksLikeApiKey("13112345"), false);
  assert.equal(looksLikeApiKey("sk-short"), false);
  assert.equal(looksLikeApiKey("sk-1234567890 abcdef"), false);
});

test("interactive setup refuses an implausible key unless confirmed", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-setup-short-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const previousXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  t.after(() => {
    if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousXdg;
  });

  const answers = ["https://short.example.com", "13112345", "n"];
  const reject = runSetup(parseArgs([]), { baseUrlProvided: false, apiKeyProvided: false }, {
    interactive: true,
    prompt: async () => answers.shift() ?? "",
  });
  await assert.rejects(reject, /已取消保存/);
  assert.equal(existsSync(join(dir, "sub2api-image", "config.env")), false);

  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const confirmAnswers = ["https://short.example.com", "13112345", "y"];
  const saved = await runSetup(parseArgs([]), { baseUrlProvided: false, apiKeyProvided: false }, {
    interactive: true,
    prompt: async () => confirmAnswers.shift() ?? "",
  });
  assert.equal(saved.credentials.apiKey, "13112345");
  assert.match(
    readFileSync(join(dir, "sub2api-image", "config.env"), "utf8"),
    /^SUB2API_API_KEY=13112345$/m,
  );
});

test("missing credentials fail fast in a non-interactive shell", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-nocreds-"));
  const skillDir = process.cwd();
  t.after(() => {
    process.chdir(skillDir);
    rmSync(dir, { recursive: true, force: true });
  });
  const previous = process.env.SUB2API_API_KEY;
  process.env.SUB2API_API_KEY = "";
  t.after(() => {
    if (previous === undefined) delete process.env.SUB2API_API_KEY;
    else process.env.SUB2API_API_KEY = previous;
  });
  process.chdir(dir);
  await assert.rejects(() => run(["draw a cat"]), /Missing API key/);
});


test("input image selects direct edits with the image model and normalized base URL", () => {
  for (const endpoint of [[], ["--endpoint", "images"], ["--endpoint", "edits"]]) {
    const req = buildRequest(parseArgs([
      "add a puppy", ...endpoint, "--base-url", "https://example.com/proxy/v1/",
      "--input-image", "https://example.com/cat.png",
    ]));
    assert.equal(req.url, "https://example.com/proxy/v1/images/edits");
    assert.equal(req.payload.model, "gpt-image-2");
    assert.deepEqual(req.payload.images, [{ image_url: "https://example.com/cat.png" }]);
    assert.equal(req.payload.stream, undefined);
    assert.equal(req.payload.size, "3840x2160");
    assert.equal(req.payload.tools, undefined);
  }
});

test("explicit edits requires an input image before making a request", () => {
  assert.throws(() => buildRequest(parseArgs(["edit", "--endpoint", "edits"])), /input-image is required/);
});

test("explicit Responses editing retains the selected text model", () => {
  const req = buildRequest(parseArgs([
    "edit", "--endpoint", "responses", "--responses-model", "supported-text-model",
    "--base-url", "https://example.com/v1", "--input-image", "data:image/png;base64,Y2F0",
  ]));
  assert.equal(req.url, "https://example.com/v1/responses");
  assert.equal(req.payload.model, "supported-text-model");
  assert.equal(req.payload.images, undefined);
  assert.equal((req.payload.input as any[])[0].content[1].image_url, "data:image/png;base64,Y2F0");
});

test("responses route fails fast when the text model is unavailable to the key", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-models-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls += 1;
    assert.equal(url, "https://example.com/v1/models");
    return new Response(JSON.stringify({ data: [{ id: "gpt-image-2" }] }), {
      headers: { "Content-Type": "application/json" },
    });
  });
  await assert.rejects(
    () => run(["draw", "--endpoint", "responses", "--responses-model", "gpt-5.5",
      "--base-url", "https://example.com", "--api-key", "test-key", "--output-dir", dir]),
    /not available to this API key/,
  );
  assert.equal(calls, 1);
});

test("responses route proceeds when the text model is listed by the key", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-responses-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const final = Buffer.from("responses image");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls += 1;
    if (url.endsWith("/v1/models")) {
      return new Response(JSON.stringify({ data: [{ id: "gpt-5.4-mini" }] }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    assert.equal(url, "https://example.com/v1/responses");
    const body = JSON.parse(init.body as string);
    assert.equal(body.model, "gpt-5.4-mini");
    return new Response(JSON.stringify({ output: [{ type: "image_generation_call", result: final.toString("base64") }] }), {
      headers: { "Content-Type": "application/json" },
    });
  });
  assert.equal(await run(["draw", "--endpoint", "responses", "--responses-model", "gpt-5.4-mini",
    "--base-url", "https://example.com", "--api-key", "test-key", "--output-dir", dir, "--prefix", "resp"]), 0);
  assert.equal(calls, 2);
  assert.deepEqual(readFileSync(join(dir, "resp-01.png")), final);
});

test("edit SSE handles partial and final events with type or event-name fallback", () => {
  for (const includeType of [true, false]) {
    const frame = (type: string, b64: string) => `event: ${type}\r\ndata: ${JSON.stringify({
      ...(includeType ? { type } : {}), b64_json: b64, partial_image_index: 0,
    })}\r\n\r\n`;
    const response = parseSSEText(frame("image_edit.partial_image", "cHJldmlldw==") + frame("image_edit.completed", "ZmluYWw="));
    assert.deepEqual([...iterPartialB64Images(response)], ["cHJldmlldw=="]);
    assert.deepEqual([...iterB64Images(response)], ["ZmluYWw="]);
  }
});

test("CLI editing with explicit --stream uploads source bytes and saves final bytes from fragmented SSE", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-edit-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = Buffer.from("source image fixture");
  const final = Buffer.from("edited image fixture");
  const input = join(dir, "source.png");
  writeFileSync(input, source);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls += 1;
    assert.equal(url, "https://example.com/v1/images/edits");
    const body = JSON.parse(init.body as string);
    assert.equal(body.images[0].image_url, `data:image/png;base64,${source.toString("base64")}`);
    assert.equal(body.model, "gpt-image-2");
    const raw = `: keepalive\n\nevent: image_edit.partial_image\ndata: {"b64_json":"cHJldmlldw=="}\n\n` +
      `event: image_edit.completed\ndata: ${JSON.stringify({type: "image_edit.completed", b64_json: final.toString("base64")})}\n\ndata: [DONE]\n\n`;
    const bytes = new TextEncoder().encode(raw);
    return new Response(new ReadableStream({ start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    }}), { headers: { "Content-Type": "text/event-stream" } });
  });
  assert.equal(await run(["add a puppy", "--input-image", input, "--stream", "--base-url", "https://example.com/v1",
    "--api-key", "test-key", "--output-dir", dir, "--prefix", "edited"]), 0);
  assert.equal(calls, 1);
  assert.deepEqual(readFileSync(join(dir, "edited-01.png")), final);
  assert.deepEqual(readFileSync(input), source);
});

test("CLI editing defaults to non-streaming JSON and saves the final image", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-edit-json-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const final = Buffer.from("non-streaming edited image");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    calls += 1;
    const body = JSON.parse(init.body as string);
    assert.equal(body.stream, undefined);
    assert.equal((init.headers as Record<string, string>).Accept, "application/json");
    return new Response(JSON.stringify({ data: [{ b64_json: final.toString("base64") }] }), {
      headers: { "Content-Type": "application/json" },
    });
  });
  assert.equal(await run(["edit", "--input-image", "data:image/png;base64,Y2F0", "--base-url", "https://example.com",
    "--api-key", "test-key", "--output-dir", dir, "--prefix", "plain"]), 0);
  assert.equal(calls, 1);
  assert.deepEqual(readFileSync(join(dir, "plain-01.png")), final);
});

test("partial-only editing saves diagnostics and returns failure without a final or retry", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sub2api-edit-partial-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return new Response('event: image_edit.partial_image\ndata: {"b64_json":"cHJldmlldw=="}\n\n',
      { headers: { "Content-Type": "text/event-stream" } });
  });
  assert.equal(await run(["edit", "--input-image", "data:image/png;base64,Y2F0", "--stream", "--api-key", "test-key",
    "--base-url", "https://example.com", "--output-dir", dir, "--prefix", "partial"]), 1);
  assert.equal(calls, 1);
  assert.deepEqual(readdirSync(dir), ["partial-partial-01.png"]);
  assert.equal(readFileSync(join(dir, "partial-partial-01.png"), "utf8"), "preview");
});
