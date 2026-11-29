export async function listModels(options) {
    const baseUrl = options.baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/, "");
    const response = await fetch(`${baseUrl}/v1/models`, {
        headers: {
            Authorization: `Bearer ${options.apiKey}`,
            Accept: "application/json",
            "User-Agent": options.userAgent.trim(),
        },
        signal: AbortSignal.timeout(Math.min(options.timeout, 15) * 1000),
    });
    if (!response.ok)
        throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    const ids = new Set();
    if (Array.isArray(body?.data)) {
        for (const model of body.data) {
            if (typeof model?.id === "string" && model.id.trim() && !/[\u0000-\u001f\u007f-\u009f]/u.test(model.id)) {
                ids.add(model.id.trim());
            }
        }
    }
    return [...ids];
}
