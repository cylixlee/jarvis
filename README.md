![Jarvis](./docs/banner.png)

English | [中文](./README.zh-CN.md)

![version](https://img.shields.io/badge/version-0.3.6-blue)
![status](https://img.shields.io/badge/status-early%20days-orange)

A browser side panel that talks to the LLM of your choice with your own API key. No account, no backend, no subscription. Keys, settings and conversations stay in your browser profile.

## What it does

- **Chat in the side panel.** The extension never injects buttons, bubbles or iframes into pages.
- **Bring your own provider.** OpenAI, Anthropic, Google Gemini, DeepSeek, Z.AI, xAI, Groq, Mistral, Moonshot, MiniMax, OpenRouter, or any OpenAI/Anthropic-compatible endpoint such as Ollama, vLLM, LM Studio or one-api. Model lists come from the provider's own `/models` endpoint; unknown model IDs can be added by hand.
- **Page context.** Attach the page you are reading (Readability → Markdown) or select text and run explain / translate / rewrite / summarize. Prompts are editable in settings.
- **Branches.** Regenerate a reply, edit an earlier message, or branch a conversation from any point. Nothing is overwritten.
- **Browser control, off by default.** Flip one switch in the composer and the model can snapshot pages, click, fill forms, press keys, drag, navigate tabs and take screenshots. The tool interface follows Chrome DevTools MCP (same tool names, same `uid` snapshot model), implemented inside the extension without attaching a debugger.
- **Replies survive a closed panel.** Generation runs in an offscreen document instead of the service worker.
- **English and 简体中文**, switchable at runtime.

## Install

You need Chrome or Edge 116+ (Manifest V3, side panel, offscreen documents).

```bash
pnpm install
pnpm build
```

Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick `.output/chrome-mv3`.

To hand a build to someone else:

```bash
pnpm zip            # .output/jarvis-<version>-chrome.zip
```

## First run

1. Click the Jarvis icon in the toolbar, or press `Alt+Shift+J`.
2. Open **Settings → Providers → Add provider**.
3. Choose a built-in provider, or OpenAI-compatible / Anthropic-compatible if you run your own endpoint. Paste the key (and base URL for compatible endpoints). The extension probes `/models` automatically; tick the models you want.
4. Back in the chat, pick a model in the composer and send something.

## About your API keys

Keys are stored as plain text in `chrome.storage.local`. Anyone who can open your browser profile can read them. There is no way around that for a client-side BYOK extension, so protect your profile and use keys with limits.

The extension makes network requests only to providers you configure. No telemetry, no remote config, no update pings.

## Browser control

Off until you press the pointer button in the composer. Once on, the model can operate every tab without asking again, so turn it off when you are done.

The tool layer mirrors Chrome DevTools MCP:

- `list_pages`, `select_page`, `close_page`, `new_page`, `navigate_page`
- `take_snapshot` (accessibility-style tree with `uid`s), `click`, `hover`, `fill`, `fill_form`, `type_text`, `press_key`, `drag`
- `evaluate_script` (runs in the page's main world), `take_screenshot`, `wait_for`

Limitations you will run into:

- Input events are synthesized by the page's DOM, so `event.isTrusted` is `false`. Most sites don't care; a few aggressive anti-bot checks will.
- `take_screenshot` captures the visible viewport. Element screenshots are cropped from that. `fullPage` is not available.
- Console, network and emulation tools are not implemented, and browser dialogs (`alert`/`confirm`) are not intercepted.
- `chrome://` pages, the Web Store and PDFs cannot be controlled.
- `evaluate_script` runs in the page world, so it is subject to that page's CSP. If the site forbids `unsafe-eval`, it fails.
- Snapshots are token-hungry on long pages. Prefer them over screenshots for acting, and re-snapshot after every change.

## Permissions

| Permission | Why |
|---|---|
| `sidePanel` | The whole UI. |
| `storage`, `unlimitedStorage` | Settings, provider configs, conversations, attachments. |
| `offscreen` | Long-running streams outside the service worker. |
| `tabs`, `scripting`, `<all_urls>` | Read page text, take screenshots, and (when enabled) operate tabs. |
| `contextMenus` | "Open Jarvis" in the page context menu. |

## Development

```bash
pnpm dev            # Chrome with the extension loaded
pnpm compile        # tsc --noEmit
pnpm build          # production build in .output/chrome-mv3
pnpm zip
```

Design notes and the rules for working on this codebase are in [AGENTS.md](./AGENTS.md).

Layout:

```
src/
  entrypoints/
    background.ts      service worker: tab APIs, screenshot, message routing
    offscreen/         the engine: agent loop, pi-ai streams, IndexedDB writes
    sidepanel/         the only UI
    content.ts         page tools (snapshot, click, fill, ...) and page extraction
  core/
    agent/             tool schemas, page-side snapshot and actions
    llm/               provider registry, protocol, run engine
    storage/           IndexedDB repositories and chrome.storage wrappers
    types.ts           shared data model
  ui/                  Markdown, dropdowns, dialogs
  i18n/                typed message catalogs
public/_locales/       manifest strings
```
