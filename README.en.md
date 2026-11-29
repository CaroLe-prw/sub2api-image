<p align="right">
  <a href="README.md"><img alt="中文 README" src="https://img.shields.io/badge/%E4%B8%AD%E6%96%87-README-blue"></a>
</p>

# sub2api-image

[![skills.sh](https://skills.sh/b/CaroLe-prw/sub2api-image)](https://skills.sh/CaroLe-prw/sub2api-image)

A Codex-compatible agent skill and TypeScript CLI for generating, saving, and debugging high-resolution AI images through a sub2api OpenAI-compatible endpoint.

Use it when you need a local `SUB2API_BASE_URL` / `SUB2API_API_KEY` based image workflow for `/v1/images/generations` or `/v1/responses`, especially 4K outputs such as `3840x2160` and `2160x3840`, non-streaming requests by default, opt-in partial-image diagnostics, and Cloudflare 524 timeout troubleshooting.

> **Streaming is forbidden by default**: requests use `stream=false`. Some sub2api groups/upstream models reject `stream`, producing errors, empty results, or dropped connections. Use `--stream` only when the user explicitly asks and the group/model is confirmed to support it.

## One-command install (asks for env during install)

Enter the base URL and API key, then confirm to list models visible to that key. Select an image-capable model by number, or enter `0` to type a model ID. Enter accepts the configured model if listed, otherwise the first entry. If discovery fails or returns an empty list, type an ID or accept the displayed fallback. Setup saves your choice to the user-level config.

```bash
curl -fsSL https://raw.githubusercontent.com/CaroLe-prw/sub2api-image/main/install.sh | bash
```

Options: `--project` (install into the current project instead of user-level), `--agent codex`, `--force` (re-enter credentials), `--no-setup` (install only).

When piping, pass flags with `bash -s --`; plain `| bash -- --force` makes bash treat `--force` as a script path:

```bash
curl -fsSL https://raw.githubusercontent.com/CaroLe-prw/sub2api-image/main/install.sh | bash -s -- --force
```

Or use the equivalent environment variables: `SUB2API_SKILL_SCOPE`, `SUB2API_SKILL_AGENT`, `SUB2API_SKILL_REPO`, `SUB2API_FORCE_SETUP=1`, `SUB2API_RUN_SETUP=0`. For CI, set `SUB2API_BASE_URL` / `SUB2API_API_KEY` to skip the prompt.

The equivalent without the script:

```bash
npx skills add CaroLe-prw/sub2api-image --skill sub2api-image -a codex -g -y --copy \
  && node ~/.agents/skills/sub2api-image/dist/openai_4k_image_generator.js --setup
```

## Install

Install the current skill for Codex (without configuring credentials):

```bash
npx skills add CaroLe-prw/sub2api-image --skill sub2api-image -a codex
```

A correct install should create a skill directory containing `SKILL.md`, `dist/`, `scripts/`, and `package.json`. If you only see `SKILL.md`, you installed an older root-level layout; refresh with the update command below.

You can also configure credentials separately after installing (see "CLI Setup" below):

```bash
cd ~/.agents/skills/sub2api-image
node dist/openai_4k_image_generator.js --setup
```

Install for all detected agents:

```bash
npx skills add CaroLe-prw/sub2api-image --skill sub2api-image
```

List the skill detected in this repository without installing it:

```bash
npx skills add CaroLe-prw/sub2api-image --list
```

Use the skill prompt without installing:

```bash
npx skills use CaroLe-prw/sub2api-image@sub2api-image
```

## Update

Recommended way to refresh the Codex install:

```bash
npx skills add CaroLe-prw/sub2api-image --skill sub2api-image -a codex -y --copy
```

Refresh all detected agents:

```bash
npx skills add CaroLe-prw/sub2api-image --skill sub2api-image --all --copy
```

Why this uses `skills add` instead of `skills update`:

`npx skills update sub2api-image -p -y` may fail with `Failed to check for deleted skills` or `Failed to update`. In that case, run the recommended `skills add ... -y --copy` command above to overwrite the installed copy with the latest repository version.

## Use

Example prompt after installation:

```text
Use $sub2api-image to generate a 4K landscape image through my sub2api endpoint and save the final image path.
```

The skill will:

- run `--setup` on first use to collect `SUB2API_BASE_URL` and `SUB2API_API_KEY` into a user-level config that survives reinstalls
- generate explicit 4K payloads for `3840x2160` or `2160x3840`
- default to non-streaming requests (`stream=false`) so groups/upstream models that reject streaming keep working
- capture final images and partial diagnostic images from SSE only when `--stream` is explicitly enabled and supported by the upstream
- support both `/v1/images/generations` and `/v1/responses`
- report saved image paths and diagnostics without printing full API keys

## CLI Setup

After installing, run the setup command once and follow the prompts:

```bash
node dist/openai_4k_image_generator.js --setup
```

It saves `SUB2API_BASE_URL` and `SUB2API_API_KEY` to the user-level config (`~/.config/sub2api-image/config.env`; `%APPDATA%\sub2api-image\config.env` on Windows; `$XDG_CONFIG_HOME` respected) with `600` permissions. That path is outside the skill directory, so `skills add --copy` reinstalls keep it.

For non-interactive shells (CI, scripts), pass values directly:

```bash
node dist/openai_4k_image_generator.js --setup \
  --base-url https://your-sub2api.example.com \
  --api-key sk-...
```

A project `.env` still works. Precedence is: process environment → `.env` next to the skill → saved user config.

```env
SUB2API_BASE_URL=https://your-sub2api.example.com
SUB2API_API_KEY=sk-...
# Optional. Override per request with --image-model.
SUB2API_IMAGE_MODEL=gpt-image-2
```

Replace `https://your-sub2api.example.com` with your own deployed sub2api domain. You can also override it per command with `--base-url https://your-sub2api.example.com`.

Install dependencies for development:

```powershell
cd .\sub2api-image
npm install
```

## CLI Run

Preferred compiled JavaScript:

```powershell
node .\dist\openai_4k_image_generator.js `
  "cinematic xianxia sword immortal, sea of clouds, glowing sword, no text, no watermark" `
  --size 3840x2160 `
  --quality high `
  --output-dir output
```

TypeScript source:

```powershell
npx tsx .\scripts\openai_4k_image_generator.ts `
  "cinematic xianxia sword immortal, sea of clouds, glowing sword, no text, no watermark" `
  --size 3840x2160 `
  --quality high `
  --output-dir output
```

Dry run:

```powershell
npm run dry-run
```

## Python Request Script

The repository also includes a standalone Python request script:

```powershell
python .\openai_4k_image_request.py `
  "cinematic xianxia sword immortal, sea of clouds, glowing sword, no text, no watermark" `
  --size 3840x2160 `
  --quality high `
  --output-dir output
```

Use this script when you want to send sub2api/OpenAI-compatible image generation requests without entering the Node/TypeScript toolchain. It reads `SUB2API_BASE_URL`, `SUB2API_API_KEY`, and `SUB2API_USER_AGENT` from `.env`, and defaults to `gpt-image-2`, `3840x2160`, and `stream=false`.

The Python script supports:

- `/v1/images/generations`: the default endpoint
- `/v1/responses`: advanced escape hatch; requires an explicit `--responses-model` and a group with a usable text model (never guess `gpt-5.5`, which is retired)
- `--input-image ./input.png`: include a local image, URL, or data URL for the Responses API
- non-streaming requests by default; parses SSE final/partial image events only with explicit `--stream` and upstream support
- `--dry-run`: print the URL and JSON body without sending a request

Install the Python dependency before first use:

```powershell
pip install python-dotenv
```

Dry run example:

```powershell
python .\openai_4k_image_request.py "test prompt" --dry-run
```

## CLI Options

- `--size 3840x2160` for landscape 4K
- `--size 2160x3840` for portrait 4K
- `--endpoint images` for `/v1/images/generations`
- `--endpoint responses`: advanced escape hatch; its top-level `model` is a text model, so image-only groups cannot use it. Requires an explicit `--responses-model`.
- `--responses-model MODEL`: only with `--endpoint responses`; no default, never guess `gpt-5.5`
- `--input-image ./input.png` with `--endpoint responses`
- `--no-stream`: the default; do not enable streaming
- `--stream`: escape hatch, only when the user explicitly asks and the upstream supports it
- `--partial-images NUMBER`: only useful with `--stream`
- `--dry-run` to print URL and JSON body without sending

## Repository Layout

```text
.
├── README.md
├── README.en.md
├── install.sh                # one-command install + interactive setup
├── LICENSE
└── sub2api-image/
    ├── SKILL.md
    ├── agents/
    │   └── openai.yaml
    ├── package.json
    ├── package-lock.json
    ├── tsconfig.json
    ├── openai_4k_image_request.py
    ├── scripts/
    │   ├── openai_4k_image_generator.ts # thin executable entrypoint
    │   ├── cli.ts                       # command orchestration
    │   ├── args.ts                      # CLI parsing and defaults
    │   ├── env.ts                       # .env loading and key masking
    │   ├── payload.ts                   # /images and /responses payload builders
    │   ├── request.ts                   # JSON and SSE HTTP requests
    │   ├── sse.ts                       # OpenAI image stream event parsing
    │   ├── save.ts                      # final and partial image saving
    │   ├── types.ts                     # shared types
    │   ├── errors.ts                    # typed CLI errors
    │   └── test.ts                      # local unit tests
    └── dist/
        └── openai_4k_image_generator.js
```

## Validate

From a repository checkout, enter the skill directory first:

```powershell
cd .\sub2api-image
```

Run the local test suite:

```powershell
npm test
```

Build the compiled CLI:

```powershell
npm run build
```

Check `skills.sh` / `npx skills` repository detection:

```bash
npx skills add CaroLe-prw/sub2api-image --list
```

## Diagnostics

- `1010`: Cloudflare blocked the request before it reached sub2api. Add or adjust WAF Skip rules for `/v1/*`.
- `524`: The request reached the origin but did not complete fast enough. Do not enable streaming just to work around it; raise `--timeout`, check server-side keepalive, or use a faster model/group. Use `--stream` only when the upstream supports it and the user explicitly asks.
- `partial image received`: only appears with explicit streaming; the stream is alive and upstream generation started.
- `gpt-5.5` or another text model in request logs: that is the Responses route or the built-in image tool, not this skill's default. Use the default images/edits route where `model` defaults to `gpt-image-2`.
- `*-partial-XX.png`: Partial diagnostic image. It is not the final 4K output.
- `<prefix>-XX.png`: Final saved image.

## Development

```powershell
cd .\sub2api-image
npm test
npm run build
```

The tests cover argument defaults (non-streaming), payload construction, URL selection, final image SSE extraction, partial image SSE extraction, response summaries, and API key masking.

## Topics

`codex-skill`, `agent-skills`, `skills-sh`, `sub2api`, `openai-compatible`, `image-generation`, `4k-image-generator`, `typescript`, `nodejs`, `sse-streaming`, `cloudflare-524`, `responses-api`, `images-generations`
