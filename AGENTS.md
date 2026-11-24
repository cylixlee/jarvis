# AGENTS.md

Notes for anyone (human or agent) changing this codebase. Read this before editing; most of it is hard-won and not obvious from the source.

## What this is

Jarvis is a Chrome MV3 extension: an AI chat sidebar that uses the user's own API keys. There is no backend. Everything runs locally; the only network traffic goes to the providers the user configures.

Stack: WXT + SolidJS + TypeScript, `@earendil-works/pi-ai` for model adapters, `@earendil-works/pi-agent-core` for the agent/tool loop, IndexedDB (`idb`) for data, `chrome.storage.local` for settings and provider configs.

## Commands

```bash
pnpm exec tsc --noEmit     # must pass
pnpm exec wxt build        # must pass; output in .output/chrome-mv3
pnpm dev                   # Chrome with the extension loaded
pnpm zip                   # distributable zip
```

Run both checks after every change. `wxt build` does not type-check, so a green build alone means nothing.

Bump `version` in `package.json` for each delivery; it shows up in `chrome://extensions` and in Settings → About and is the only way to tell which build a screenshot came from.

## Execution contexts (the source of most bugs)

There are four contexts, each with different APIs:

| Context | Entry | Can use |
|---|---|---|
| Service worker | `entrypoints/background.ts` | `tabs`, `windows`, `scripting`, `storage`, `debugger` (not used) |
| Offscreen document | `entrypoints/offscreen/` | `runtime` only, DOM APIs, IndexedDB, BroadcastChannel |
| Side panel | `entrypoints/sidepanel/` | DOM, IndexedDB, `chrome.storage`, `tabs` |
| Content script | `entrypoints/content.ts` | DOM, `runtime`; no `tabs`, no `storage` in practice |

Consequences that have already caused bugs:

- **Offscreen has no `tabs` and no `chrome.storage`.** Tool execution and settings must go through the service worker. `core/agent/tools.ts` therefore only calls `browser.runtime.sendMessage({type: 'tool.call'})`; it must never import the SW implementation and run it locally.
- **The engine receives the full provider config with every `run.start`.** Do not try to read settings from the offscreen context.
- **BroadcastChannel** (`jarvis:engine`) carries commands from the panel and events from the engine. Messages with no listener are silently dropped, so call `engineClient.ensure()` before `run.start`.
- **Content scripts are injected at `document_idle`**, which can land after `tabs.get().status === 'complete'`. Always ping (`{type:'jarvis:ping'}`) before sending page tools, and inject on demand with `scripting.executeScript` if needed. Content script `main()` guards against double registration.
- **Content script / extension pages cannot use `eval` or `new Function`.** MV3 extension CSP forbids it. `evaluate_script` runs in the page's main world via `scripting.executeScript({world:'MAIN'})` and is subject to the page CSP.
- **Service worker suspension** loses in-memory state. Debugger sessions, uid maps, console buffers and similar must be treated as disposable.

## Data model

`core/types.ts` is the single source of truth.

- Conversations are a tree: each message has `parentId`, conversations point at `activeLeafId`. Regenerate/edit creates a sibling; "branch" copies the path into a new conversation.
- Messages store an ordered `parts` array: `text`, `thinking`, `page`, `image`, `tool`. Tool parts interleave with text; the UI flattens them, the engine expands them back into `assistant(toolCall)` + `toolResult` when rebuilding context.
- Attachments (images, screenshots) are stored as Blobs in the `attachments` store, referenced by id.
- IndexedDB is shared between the side panel and offscreen document (same origin), so the engine writes and the UI reads.

**Always pass values through `plain()` before crossing a structured-clone boundary** (BroadcastChannel, IndexedDB, `chrome.storage`). Solid stores and reactive proxies throw `DataCloneError`.

## LLM layer

- `core/llm/registry.ts` builds pi-ai providers from the user's config. Model IDs come from the provider's `/models` endpoint; unknown IDs are synthesized from the provider's catalog defaults. Auth is passed per request (`apiKey`, `headers`), not through pi-ai's credential store.
- `core/llm/engine.ts` builds history, runs `pi-agent-core`'s `Agent`, streams deltas over BroadcastChannel, persists parts (throttled to 150ms), records usage and `durationMs`, generates the title after the first reply.
- Tools are `AgentTool`s created by `core/agent/tools.ts`; they are only included when `browserControl` is on.
- Context trimming (`fitBudget`) drops from the front and must never start with a `toolResult` or an assistant message with `stopReason: 'toolUse'`.

## Browser control

The tool interface is copied from Chrome DevTools MCP on purpose: same names, same parameters, same `uid` snapshot text format. Do not invent alternative names or "smarter" heuristics in place of the documented ones.

- `core/agent/page-snapshot.ts` (content script): walks the DOM, maps roles/states, produces `uid=1_0 RootWebArea "Title" ...` text. UIDs are `<snapshotId>_<index>`, stable per element via `WeakMap`, and also written to `data-jarvis-uid` so the main world can resolve them.
- `core/agent/page-actions.ts` (content script): click/hover/fill/fill_form/type_text/press_key/drag/wait_for.
- `core/agent/actions.ts` (service worker): tab tools, screenshot (capture + OffscreenCanvas crop), forwards page tools to content scripts, `evaluate_script` via main world.
- Clicking uses pointer/mouse down/up plus native `.click()`. Events are synthesized, so `isTrusted` is false; this is an accepted limitation (no `debugger` permission).
- Do not add `chrome.debugger`. It was tried and rejected: it scopes the whole feature to a debugger permission and an infobar.

## UI conventions

- Side panel only. No in-page UI, no popup.
- Icons are `lucide-solid` only. No emoji, no Unicode glyphs as icons.
- No native `<select>`, `confirm()` or alerts; use the in-house `Dropdown`, `ModelPicker`, `ConfirmButton`.
- General settings apply immediately (debounced inputs). Provider editor has an explicit Save and a leave guard that prompts before discarding edits.
- i18n: every visible string goes through `t('key')` with both `en` and `zh-CN` catalogs typed as `Record<MsgKey, string>`. Adding a key to one catalog requires adding it to the other.
- Assistant trace UI: thinking and tool calls are one collapsible row. While streaming, the row shows the current activity (`Tool name + args`, `Thinking`, `Answering…`); when done it becomes `Worked for 42s`. Label changes are debounced 500ms and fade; terminal states switch immediately. Reuse `TraceRow` instead of inventing new folds.
- Markdown/highlight/KaTeX are lazy-loaded (`ui/Markdown.tsx`) to keep first paint small. Keep new heavy dependencies out of the initial bundle.
- CSS variables for theme colors live in `src/styles/app.css` (`--accent`, `--muted`, `--border`, `--panel`, `--danger`, ...). Use them, not hard-coded colors.

## Settings and provider configs

- `core/storage/settings.ts` merges on read so older/partial values never break the UI. Add new fields to `DEFAULT_SETTINGS` in `core/types.ts`.
- Provider configs live in `chrome.storage.local`; API keys are plain text by design (documented in the README).
- Provider probing (`sidepanel/providerProbe.ts`) hits `/models` with the provider-specific auth header, debounced 800ms, and skips when models already exist.

## Style

- Comments explain *why*, not *what*. Don't narrate code.
- Prefer small functions and explicit types over clever abstractions. This is a one-person codebase; readability wins.
- When you fix a bug, check whether the same mistake exists in another execution context (see the table above).
