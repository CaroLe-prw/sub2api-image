---
name: sub2api-image
description: Generate, edit, and debug high-resolution images through sub2api using TypeScript/Node. Use for sub2api image generation or editing, 4K output, non-streaming requests by default, Cloudflare 524 diagnostics, and partial image capture.
---

# sub2api-image

Use this skill when the user wants TypeScript/Node image generation or editing through sub2api rather than Codex's built-in image tool.

## 禁止使用流式（重要）

- **默认且必须使用非流式请求**（`stream=false`）。CLI 默认已经是非流式，不要额外传 `--stream`。
- 原因：部分 sub2api 分组或上游模型不支持 `stream`，开启后会直接报错、返回空结果或中途断开。
- 只有用户明确要求流式，并且已确认当前分组与模型支持流式时，才允许临时加 `--stream`；其他情况一律禁止。
- 非流式请求遇到慢速 4K 或 Cloudflare 524 时，优先加大 `--timeout`、检查服务端 keepalive，或换更快的模型/分组；不要靠开启流式绕过。
- `--partial-images` 只在显式流式时生效，默认不要发送。

## 禁止用 Responses 路由生图（重要）

- **不要传 `--endpoint responses`，也不要传 `--responses-model`。**
- 原因：Responses 路由的顶层 `model` 必须是文本模型，图片模型只能放在 `tools[].model`。sub2api 的图片分组通常只开放图片模型，文本模型会被直接拒绝；`gpt-5.5` 已经下架，更不能拿它来生图。
- 生图和改图一律走默认的 `/v1/images/generations` / `/v1/images/edits`，请求使用配置的图片模型，默认 `gpt-image-2`。
- 只有用户明确要求，并且确认该 key 的分组有可用文本模型时，才允许 `--endpoint responses` 加显式 `--responses-model`。CLI 不再提供默认文本模型，缺失时会直接报错；请求前还会用 `/v1/models` 校验一次。
- 如果请求里出现 `gpt-5.5` 或其它文本模型，说明走错了路由，不是本 skill 的默认行为。

## Workflow

1. Work from the skill root that contains this `SKILL.md`.
2. Make sure credentials exist. If `SUB2API_BASE_URL` / `SUB2API_API_KEY` are not already available, run the setup command once and follow its prompts:

```bash
node dist/openai_4k_image_generator.js --setup
```

Confirm the credentials to list models visible to the key. Select an image-capable model by number, press Enter for the displayed default, or enter `0` to type an ID. If discovery fails, setup accepts a manual ID. It writes `SUB2API_BASE_URL`, `SUB2API_API_KEY` and `SUB2API_IMAGE_MODEL` to the user-level config
(`~/.config/sub2api-image/config.env`, `%APPDATA%\sub2api-image\config.env` on Windows, `$XDG_CONFIG_HOME` respected). That file lives outside the skill directory, so `skills add --copy` reinstalls keep it. Non-interactive shells can pass `--setup --base-url URL --api-key KEY` instead. A project `.env` or process environment still takes precedence over the saved config.

3. Prefer the compiled JS entrypoint for normal use:

```powershell
node .\dist\openai_4k_image_generator.js `
  "剑仙，云海，发光长剑，无文字无水印" `
  --size 3840x2160 `
  --quality high `
  --output-dir output
```

4. For development, run the TypeScript source:

```powershell
npx tsx .\scripts\openai_4k_image_generator.ts "test prompt" --dry-run
```

5. If Node/TypeScript is inconvenient, use the bundled Python request script:

```powershell
python .\openai_4k_image_request.py "test prompt" --dry-run
```

Install `python-dotenv` first if Python reports that `dotenv` is missing.

6. Report final image paths, partial image paths (only if streaming was explicitly used), and any Cloudflare diagnostic in plain language. Never print full API keys.

## Edit an existing image (Node entrypoint)

Inspect the input image, preserve the requested subject and other invariants, and pass the actual image with `--input-image`. Do not substitute a text-only regeneration.

```bash
node dist/openai_4k_image_generator.js \
  "保留原来的猫咪和窗边暖光，在身旁添加一只依偎着的小狗，无文字无水印" \
  --input-image /absolute/path/cat.png \
  --size 3840x2160 --quality high --output-dir /absolute/path/output
```

- With `--input-image`, the default `images` mode automatically uses `/v1/images/edits`. Explicit `--endpoint edits` is also supported and requires an input image. Paths, HTTP(S) URLs, and data URLs are accepted.
- This route uses the selected image model directly (default `gpt-image-2`), without a client-selected text model. Prefer it for image-only API-key groups.
- Use `--endpoint responses --responses-model MODEL` only when the user explicitly requires it and the key's group is confirmed to support that text model. Never guess a text model (`gpt-5.5` is retired), and do not fall back to Responses after an ambiguous edit outcome.
- The Node parser accepts both `image_edit.completed` / `image_edit.partial_image` and `image_generation.*` events. Partials are never treated as final images. The Python fallback does not implement this direct-edit workflow; use the compiled Node entrypoint for edits.
- Use a new output directory or prefix to preserve the original. If a request produces no final image, report the diagnostic before retrying; do not automatically resend a potentially completed paid request.

## Notes

- Replace `SUB2API_BASE_URL` with the user's own deployed sub2api domain.
- The Node entrypoint accepts a base URL with or without a trailing `/v1`. Credentials resolve in this order: process environment, then a `.env` next to the skill, then the saved user config. Prefer `--setup` over hand-editing `.env`, because `skills add --copy` wipes files inside the skill directory; do not put real keys in skill files or examples.
- Treat 4K as explicit pixel sizes: `3840x2160` or `2160x3840`.
- Streaming is disabled by default because some sub2api groups/upstream models reject `stream=true`. Do not enable it unless the user explicitly asks and the upstream is confirmed to support it.
- `*-partial-XX.png` files are diagnostics only; final images are saved as `<prefix>-XX.png`.
- `gpt-5.5` is retired on ChatGPT-sign-in upstreams. Do not send it, and do not use the Responses text-model route for image-only groups.
- `openai_4k_image_request.py` is a standalone Python fallback that supports `/v1/images/generations`, `/v1/responses` (explicit `--responses-model` required), `--input-image`, non-streaming requests by default, opt-in SSE via `--stream`, and `--dry-run`.
- After editing TypeScript, run `npm test` and `npm run build`; distribute the rebuilt `dist/` together with the source so the normal entrypoint includes the fix.
- The bundled `dist/` directory is enough for normal use; use `scripts/` only for development or debugging.
