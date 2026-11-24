# Jarvis

A Bring-Your-Own-Key AI sidebar that fully belongs to you. No account, no backend, no subscription — your API keys, your conversations, your browser.

> 中文说明见 [README.zh-CN.md](./README.zh-CN.md)

## What it does

- **Sidebar only.** Jarvis lives in the browser side panel; it never injects UI into pages.
- **BYOK.** Bring keys for OpenAI, Anthropic, DeepSeek, Z.AI, OpenRouter, or any OpenAI/Anthropic-compatible endpoint (Ollama, vLLM, LM Studio, one-api, …).
- **Page context.** Attach the current page (Readability → Markdown) as context, with a one-click chip to remove it and a per-site opt-out.
- **Selection actions.** Select text on a page and use it from the sidebar: explain, translate, rewrite, summarize — all template-editable.
- **Browser control (opt-in).** Toggle the pointer button in the composer and Jarvis drives your tabs with the same tool interface and uid snapshot model as Chrome DevTools MCP — implemented natively in the extension (no debugger attachment): clicks, typing, form filling, drag, navigation, screenshots. Off by default; once you switch it on, every action is allowed without further prompts.
- **Streaming that survives.** Replies run in an offscreen document, so closing the sidebar does not kill them.
- **Local-first history.** Conversations, messages and images live in IndexedDB in your browser profile.
- **Branches.** Regenerate, edit an earlier message, or branch a conversation from any message.
- **i18n from day one.** English and 简体中文, switchable at runtime.

## Install

Requires Chrome / Edge 116+ (Manifest V3, `sidePanel`, `offscreen`).

```bash
pnpm install
pnpm build          # → .output/chrome-mv3
```

Then open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `.output/chrome-mv3`.

Optionally build a zip for distribution:

```bash
pnpm zip            # → .output/jarvis-<version>-chrome.zip
```

## First run

1. Click the Jarvis icon in the toolbar (or press `Alt+Shift+J`) to open the sidebar.
2. Open **Settings → Providers → Add provider**.
3. Pick a type:
   - Built-in provider (OpenAI / Anthropic / DeepSeek / Z.AI / OpenRouter): paste your key, fetch the model list, tick the models you want.
   - OpenAI-compatible / Anthropic-compatible: paste the base URL and key, fetch models (or add model IDs by hand).
4. Go back to the chat, pick a model in the composer, and send a message.

## Permissions

| Permission | Why |
|---|---|
| `sidePanel` | The whole UI. |
| `storage`, `unlimitedStorage` | Settings, provider configs, chat history. |
| `offscreen` | Long-lived streaming outside the service worker lifecycle. |
| `tabs`, `scripting`, `<all_urls>` | Read the current page's text, take screenshots, and (when you enable browser control) click, type and navigate. |
| `contextMenus` | “Open Jarvis” from the page context menu. |

Jarvis makes no requests except to the providers **you** configure. There is no telemetry and no remote config.

> **Note on keys:** API keys are stored unencrypted in `chrome.storage.local`. Anyone with access to your browser profile can read them. That is inherent to a BYOK browser extension; keep your profile protected.

## Development

```bash
pnpm dev            # launches Chrome with the extension
pnpm compile        # tsc --noEmit
pnpm build
```

Architecture and design decisions live in [docs/architecture.md](./docs/architecture.md).

Project layout:

```
src/
  entrypoints/
    background.ts        # lifecycle only: offscreen, side panel behaviour, screenshot
    offscreen/           # the engine: owns pi-ai streams, writes IndexedDB
    sidepanel/           # the only UI
    content.ts           # passive: reports selection, extracts page text on request
  core/                  # framework-free logic (storage, protocol, provider registry, engine)
  ui/                    # shared Solid components (streaming Markdown, highlighting)
  i18n/                  # typed message catalogs
public/_locales/         # manifest strings only
```
