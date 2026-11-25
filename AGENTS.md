# AGENTS.md

Notes for anyone (human or agent) changing this codebase. Read this before editing; most of it is hard-won and not obvious from the source. If you only read one section, read **The round trip of one message**.

## What this is

Jarvis is a Chrome MV3 extension: an AI chat sidebar that uses the user's own API keys. There is no backend. Everything runs locally; the only network traffic goes to the providers the user configures.

Stack: WXT + SolidJS + TypeScript, `@earendil-works/pi-ai` for model adapters, `@earendil-works/pi-agent-core` for the agent/tool loop, IndexedDB (`idb`) for data, `chrome.storage.local` for settings and provider configs.

## Layout

All source lives under `src/` (`wxt.config.ts` sets `srcDir: 'src'`). Every path in this document is relative to the repo root and therefore starts with `src/`.

```
src/entrypoints/background.ts        service worker: tabs, scripting, screenshot, tool dispatch
src/entrypoints/offscreen/           offscreen document; main.ts is 3 lines, everything else is in core/llm/
src/entrypoints/sidepanel/           the UI
  store/                             the single UI store: state, selectors, sync, models, engine-events, page, actions
  MessageList/MessageItem/           chat view; TraceRow.tsx + ToolRow.tsx are the collapsible trace
  SettingsView/ProviderEditor/       settings, split per tab (ProvidersTab, GeneralTab, AboutTab)
  Composer.tsx, Drawer.tsx, ModelPicker.tsx, pageContext.ts, providerProbe.ts, engineClient.ts
src/entrypoints/content.ts           content script: page extraction port + page tools
src/core/types.ts                    every shared type; the data model
src/core/llm/                        protocol.ts (wire format), registry.ts (pi-ai), engine.ts (command router), run.ts (the run loop), history.ts + budget.ts (context), title.ts, bus.ts, errors.ts, media.ts
src/core/agent/                      tool-specs.ts (names + labels, shared), tools.ts (offscreen schemas), actions.ts (SW router) + tab-session.ts/screenshot.ts/evaluate.ts (SW implementation), page-snapshot.ts + page-actions.ts (content side)
src/core/storage/                    db.ts (IDB schema), repos.ts (queries), settings.ts, providers.ts
src/ui/                              shared Solid components (Markdown, Dropdown, ConfirmButton, highlight, usePresence)
src/i18n/                            t() + en / zh-CN catalogs
src/styles/app.css                   theme CSS variables + Tailwind
```

Hotspots, i.e. where you will spend your time: `sidepanel/store/actions.ts` (~490 lines: every user-initiated mutation), then `core/agent/page-snapshot.ts` (~440) and `core/agent/tools.ts` (~410), then `core/agent/page-actions.ts` (~350), `core/llm/run.ts` (~305), `sidepanel/ProviderEditor.tsx` (~315). Nothing exceeds ~500 lines; `src/styles/app.css` (~610) is the largest file overall and is the one place where a split would only hurt.

## Commands

```bash
pnpm compile               # tsc --noEmit; must pass
pnpm test                  # vitest run; pure-function tests only
pnpm build                 # wxt build; must pass; output in .output/chrome-mv3
pnpm dev                   # Chrome with the extension loaded
pnpm zip                   # distributable zip
```

Use these scripts rather than calling `tsc` / `wxt` through `pnpm exec`; they are the project's entry points.

**After `pnpm build`, reload the extension before testing.** `wxt build` empties `.output/chrome-mv3` and re-emits chunks with fresh content hashes, so a side panel that stayed open keeps running modules whose files no longer exist. The usual symptom is sending a message and getting a generic "Request failed" after the 12s timeout, with nothing useful in the console — it is a stale-build artifact, not a bug in the engine. Close the side panel, hit Reload in `chrome://extensions`, open it again.

Run both checks after every change. `wxt build` does not type-check, so a green build alone means nothing.

**Never change `version` in `package.json`.** Versioning is owned by the human maintainer; they bump it when they cut a build. It shows up in `chrome://extensions` and in Settings → About and is the only way to tell which build a screenshot came from, which is exactly why it must not drift under agents' feet. Don't bump it for fixes, features or refactors — not even as a courtesy.

## The round trip of one message

Trace this end to end before touching anything in the chat path.

1. **Composer** (`sidepanel/Composer.tsx`) calls `actions.send(draft)`.
2. **`actions.send`** (`store/actions.ts`) validates provider/model, creates the conversation if there is none, then builds `Part[]` in this order: `page` → `image` (Blob written to the `attachments` store first) → `text`. It writes the user message with `parentId = conversation.activeLeafId ?? null`, moves `activeLeafId` to it, and pushes it into `state.allMessages` — the UI has already echoed it, the engine has not been told anything yet. Finally it fires `actions.run(...)` without awaiting it.
3. **`actions.run`** sets `pending`, calls `engineClient.ensure()` (mandatory, see below), then posts `run.start` with the **entire provider config including the API key**, the system prompt, params and `browserControl`. It arms a 12s timer that surfaces an error if `run.started` never arrives.
4. **Engine** (`core/llm/run.ts`, offscreen) creates the assistant message (`status: 'streaming'`), a `RunRecord`, moves `activeLeafId` to the assistant message, rebuilds the branch with `repo.pathTo`, converts it with `toApiMessages`, trims it with `fitBudget`, and runs `Agent.continue()`.
5. **Streaming** emits `run.delta` / `run.tool` on the BroadcastChannel. The panel appends those to `state.allMessages` **in memory only** (`appendDelta`, `applyToolEvent`) — no IDB write on the UI side. The engine persists its own copy of `parts` throttled to 150ms.
6. **Finish**: the engine does one final `putMessage` (status, `durationMs`, `usage`, `error`), `finishRun`, then emits `run.done`. The panel forgets the run and calls `reloadMessages(activeId)`, replacing the in-memory approximation with the authoritative IDB rows. So rendering correctness ultimately depends on the engine's writes, never on the deltas.

Two independent copies of the same message exist while streaming. Any change to part shapes must be applied on both sides or the UI will flicker back to something else at `run.done`.

## Execution contexts (the source of most bugs)

| Context | Entry | Can use |
|---|---|---|
| Service worker | `src/entrypoints/background.ts` | `tabs`, `windows`, `scripting`, `storage`, `contextMenus` |
| Offscreen document | `src/entrypoints/offscreen/` | `runtime` only, DOM APIs, IndexedDB, BroadcastChannel |
| Side panel | `src/entrypoints/sidepanel/` | DOM, IndexedDB, `chrome.storage`, `tabs`, `sidePanel` |
| Content script | `src/entrypoints/content.ts` | DOM, `runtime`; no `tabs`, no `storage` in practice |

Consequences that have already caused bugs:

- **Offscreen has no `tabs` and no `chrome.storage`.** Tool execution and settings must go through the service worker. `src/core/agent/tools.ts` therefore only calls `browser.runtime.sendMessage({type: 'tool.call'})`; it must never import the SW implementation and run it locally.
- **The engine receives the full provider config with every `run.start`.** Do not try to read settings from the offscreen context.
- **BroadcastChannel** (`jarvis:engine`) carries commands from the panel and events from the engine. Messages with no listener are silently dropped, so call `engineClient.ensure()` before `run.start`. `ensure()` asks the SW to create the offscreen document, then pings up to 8 times.
- **Content scripts are injected at `document_idle`**, which can land after `tabs.get().status === 'complete'`. Always ping (`{type:'jarvis:ping'}`) before sending page tools, and inject on demand with `scripting.executeScript` if needed. Content script `main()` guards against double registration.
- **Content script / extension pages cannot use `eval` or `new Function`.** MV3 extension CSP forbids it. `evaluate_script` runs in the page's main world via `scripting.executeScript({world:'MAIN'})` and is subject to the page CSP.
- **Service worker suspension** loses in-memory state. The tab selection (`selectedTabId` in `core/agent/tab-session.ts`, used by `select_page`) resets; treat anything SW-local as disposable.
- **The side panel is laid out at ~zero width before Chrome gives it its real size**, so `scrollHeight` / `clientWidth` on the first frame are nonsense. Never measure once and cache it: skip when `clientWidth === 0` and re-measure on a `ResizeObserver`. `Composer` autosizing is the reference implementation.

## Wire protocol

Two independent channels; do not mix them up.

**BroadcastChannel `jarvis:engine`** (`src/core/llm/protocol.ts`, `PROTOCOL_VERSION = 1`, envelopes dropped on version mismatch).

- Commands (panel → engine): `engine.ping`, `models.list` (implemented, no caller), `run.start`, `run.abort`.
- Events (engine → panel): `run.started`, `run.delta`, `run.tool`, `run.usage` (emitted but **not handled** by the panel; usage is read back from IDB), `run.done`, `run.error`, `conversation.updated`.

**`runtime.sendMessage` / `tabs.sendMessage`.**

- Panel → SW: `engine.ensure`, `capture.visible`, `tool.call`.
- SW → content script: `jarvis:ping` → pong, `jarvis:tool` (`{cmd, args}`).
- Content script → panel (long-lived port `jarvis:page`): `ready`, `page` (article or selection extraction), `selection` (debounced 300ms); panel → content: `extract`.

## Data model

`src/core/types.ts` is the single source of truth.

Conversations are a **tree**. Every message has `parentId`; the conversation points at `activeLeafId`, and the UI renders only the chain from that leaf to the root (`pathMessages()`).

Messages store an ordered `parts` array: `text`, `thinking`, `page`, `image`, `tool`. Tool parts interleave with text; the UI flattens them, the engine expands them back into `assistant(toolCall)` + `toolResult` when rebuilding context.

Statuses: `pending | streaming | complete | aborted | error | interrupted`. The engine writes them; `interrupted` only comes from `reconcileInterruptedRuns()` on engine boot, which also expects a leftover `tool` part with `status: 'running'` to be marked as an error ("a tool cannot survive the end of its run").

Attachments (images, screenshots) are Blobs in the `attachments` store, referenced by `attachmentId`. Only `deleteConversation` cascades into them; `deleteMessage` leaves the blob behind.

IndexedDB is shared between the side panel and offscreen document (same origin), so the engine writes and the UI reads.

**Always pass values through `plain()` before crossing a structured-clone boundary** (BroadcastChannel, IndexedDB, `chrome.storage`). Solid stores and reactive proxies throw `DataCloneError`.

### Tree operations

All in `store/actions.ts`. Get these right — they are easy to get subtly wrong.

- **`regenerate(messageId)`** — takes the message's `parentId` and starts a new run from it. The engine creates a *new sibling* assistant message and moves `activeLeafId` onto it. The old one stays in the tree.
- **`editUserMessage(messageId, text)`** — copies the message with `id = uid()` but **`parentId` unchanged**, i.e. the edited copy is a *sibling of the original*, not a child. Then it moves `activeLeafId` to the copy and runs. Anything that assumed "the new message is a child" is wrong.
- **`branchFrom(messageId)`** — `pathTo` the message, create a new conversation, re-emit every message with fresh ids chained into a single line, downgrade `streaming` to `interrupted`, drop `runId`, then open the copy. The original conversation is untouched.
- **`switchSibling(messageId, siblingId)`** — picks a sibling and then walks `deepestLeaf(siblingId)`, so switching to a branch lands on its latest leaf rather than on the sibling itself.

## LLM layer

- `src/core/llm/registry.ts` builds pi-ai providers from the user's config. Model IDs come from the provider's `/models` endpoint; unknown IDs are synthesized from the provider's catalog defaults. Auth is passed per request (`apiKey`, `headers`), not through pi-ai's credential store — `keylessAuth` exists only to satisfy pi-ai's "is this provider configured" check.
- `src/core/llm/run.ts` owns one `run.start`: it builds history, runs `pi-agent-core`'s `Agent`, streams deltas, persists parts (throttled to 150ms), records usage and `durationMs`, and hands off to title generation. `engine.ts` is only the command router; `bus.ts` is the BroadcastChannel, `errors.ts` the error classification, `media.ts` the attachment/base64 conversion.
- The run uses `agent.continue()`, not `prompt()` — the last user message is already part of the history it was handed.
- Tool results are truncated to `TOOL_RESULT_CHARS` (6000) before being stored in the part; screenshots become attachments.
- Context trimming (`fitBudget`) approximates tokens as `chars / 3.2` and drops from the front. The result must never start with a `toolResult`, nor with an assistant message whose `stopReason` is `'toolUse'`; providers reject both. Trimming is an estimate — real overflow comes back as a provider error and is classified as `context_overflow` by `classify()`.
- Tools are `AgentTool`s created by `src/core/agent/tools.ts`; they are only included when `browserControl` is on, and `AGENT_SYSTEM_PROMPT` is appended to the system prompt in that case.
- Title generation runs in the same offscreen context after a `complete` run, is capped at 32 tokens, and sanitizes meta-answers ("here is a title…") back to a truncated first user message. It is best-effort: failures are swallowed.

## Browser control

The tool interface is copied from Chrome DevTools MCP on purpose: same names, same parameters, same `uid` snapshot text format. Do not invent alternative names or "smarter" heuristics in place of the documented ones.

`src/core/agent/tool-specs.ts` is the single source for tool names and display labels, and it must stay dependency-free: the engine, the service worker and the content script all import it. The content script's handler map is typed against `PageToolName`, so adding a page tool is a type error until it is implemented. Only the JSON schemas in `tools.ts` still have to be written by hand.

- `src/core/agent/page-snapshot.ts` (content script): walks the DOM, maps roles/states, produces `uid=1_0 RootWebArea "Title" ...` text. UIDs are `<snapshotId>_<index>`, stable per element via `WeakMap`, and also written to `data-jarvis-uid` so the main world can resolve them.
- `src/core/agent/page-actions.ts` (content script): click/hover/fill/fill_form/type_text/press_key/drag/wait_for. Values are set through the native prototype setter plus real `input`/`change` events so React-like frameworks notice.
- `src/core/agent/actions.ts` (service worker): the router `runBrowserTool(name, args)`. Tab tools, screenshot and `evaluate_script` are implemented in `tab-session.ts` (selection + content-script plumbing), `screenshot.ts` (capture + OffscreenCanvas crop) and `evaluate.ts` (main-world execution) respectively. `page-snapshot.ts` and `page-actions.ts` ship to the content script.
- Clicking uses pointer/mouse down/up plus native `.click()`. Events are synthesized, so `isTrusted` is false; this is an accepted limitation (no `debugger` permission).
- Do not add `chrome.debugger`. It was tried and rejected: it scopes the whole feature to a debugger permission and an infobar.
- Unimplemented on purpose: console, network, emulation, `fullPage` screenshots, dialog handling. `chrome://`, the Web Store and PDFs are refused by `assertControllable`.

## Persistence

IndexedDB `jarvis`, version 1 (`src/core/storage/db.ts`):

| store | key | indexes |
|---|---|---|
| `conversations` | `id` | `by_updated` → `updatedAt` |
| `messages` | `id` | `by_conversation` → `[conversationId, createdAt]`, `by_status` → `status` |
| `attachments` | `id` | — |
| `runs` | `id` | `by_status` → `status` |

`chrome.storage.local` holds `settings.v1`, `providers.v1` and `ui.v1` (the active conversation id, with an explicit `null` meaning a new chat). API keys are plain text by design (documented in the README).

- `src/core/storage/settings.ts` merges on read so older/partial values never break the UI. Add new fields to `DEFAULT_SETTINGS` in `src/core/types.ts`; the synchronous placeholder in `store/state.ts` derives from it, so there is no second list to keep in sync.
- Provider probing (`src/entrypoints/sidepanel/providerProbe.ts`) hits `/models` with the provider-specific auth header, debounced 800ms, and skips when models already exist.

## Side panel state

`src/entrypoints/sidepanel/store/` exports a single `createStore` plus an `actions` object. There is no other state container; do not add one. `index.ts` re-exports the public surface (`state`, `actions`, the selectors, `setLeaveGuard`), so components import from `./store` and never from a submodule.

| module | owns |
|---|---|
| `state.ts` | `State` shape, the store itself, the synchronous settings placeholder, `applyTheme` |
| `selectors.ts` | derived reads: `activeConversation`, `pathMessages`, `siblingsOf`, `activeConfig`, `effectiveThinking`, `enabledProviders`, `modelsFor` |
| `sync.ts` | the IDB ↔ store mirror: `patchLocalConversation`, `refreshConversations`, `reloadMessages` |
| `models.ts` | `pickDefaultModel`, `refreshModels` (the `models` cache) |
| `engine-events.ts` | `handleEngineEvent` and the streaming appliers |
| `page.ts` | the `jarvis:page` port lifecycle (`connectPageBridge`, `commitPageChange`) |
| `actions.ts` | every user-initiated mutation, plus the leave guard |

Each piece of module-level mutable state (`initialised`, `leaveGuard`/`pendingLeave`, `pageCleanup`) lives in exactly one module — keep it that way when adding code, or two instances will drift apart.

- `state.allMessages` holds every message of the active conversation, not just the visible branch. `pathMessages()` / `siblingsOf()` derive the visible tree from it.
- **`state.runs` is the only record of an in-flight run**, keyed by conversation id. What the panel renders is derived through `activeRun()` — there is deliberately no second `streaming` field to keep in sync. Every engine event carries a `runId` and must be routed by it (`liveIndex()` in `store/engine-events.ts`); resolving the target from "whatever is streaming on screen" paints a background run's tokens into the foreground message and both conversations then never finish. Runs are registered in `actions.run()` *before* `run.start` is posted, because the user can switch conversations while it is in flight.
- Mutating the store always comes in pairs: `repo.*` for IDB, then `patchLocalConversation` / `setState` for the mirror. Both are needed.
- **`setState` on an object *merges*, it does not replace**: `setState('runs', {})` leaves every existing key in place, so removed entries can never be deleted that way. Use `produce` with `delete` (see `forgetRun` in `store/sync.ts`). Arrays are different and do replace wholesale, which is why `refreshConversations()` is safe.
- `state.ready` gates the whole UI. `actions.init()` reopens the conversation remembered in `ui.v1` *before* flipping `ready`, so the panel never flashes an empty state. A remembered `null` is the user's "+": stay on the empty new chat; an unknown id falls back to the most recent conversation.
- Engine events are the only asynchronous writer. `handleEngineEvent` is registered once in `init()`; keep it that way.
- The provider editor registers a leave guard (`setLeaveGuard`) that `requestLeave()` consults; navigation that would discard unsaved edits goes through `requestLeave`.

## UI conventions

- Side panel only. No in-page UI, no popup.
- Icons are `lucide-solid` only. No emoji, no Unicode glyphs as icons.
- No native `<select>`, `confirm()` or alerts; use the in-house `Dropdown`, `ModelPicker`, `ConfirmButton`.
- General settings apply immediately (debounced inputs). Provider editor has an explicit Save and a leave guard that prompts before discarding edits.
- A run's text is split by its **last tool call**: text before it is *narration* ("let me open that page"), text after it is the answer. Only the answer goes in the message body; narration folds into the `TraceRow` next to the tool rows it introduces, and the body fades out when a tool call starts. `lastToolIndex` / `answerOf` in `sidepanel/messageText.ts` own this rule — never join raw text parts into the body or into a conversation preview (`core/llm/run.ts` `finalTextOf` applies the same split).
- Assistant trace UI: thinking and tool calls are one collapsible row (`src/entrypoints/sidepanel/TraceRow.tsx`). While streaming, the row shows the current activity (`Tool name + args`, `Thinking`, `Answering…`); when done it becomes `Worked for 42s`. Label changes are debounced 500ms and fade; terminal states switch immediately. Reuse `TraceRow` instead of inventing new folds.
- Markdown/highlight/KaTeX are lazy-loaded (`src/ui/Markdown.tsx`) to keep first paint small. Keep new heavy dependencies out of the initial bundle.
- CSS variables for theme colors live in `src/styles/app.css` (`--accent`, `--muted`, `--border`, `--panel`, `--danger`, ...). Use them, not hard-coded colors.
- Every visible string goes through `t('key')`; `en` and `zh-CN` catalogs are both typed `Record<MsgKey, string>`, so adding a key to one without the other is a type error. `MsgKey` is derived from the English catalog. Manifest-level strings live separately in `public/_locales/`.

## Known gaps

Deliberate dead code and unfinished paths. Remove or wire them up rather than building on top of them:

- `models.list` is implemented in the engine but nothing calls it; the panel resolves models from its own `state.models` cache built by `refreshModels()`.
- `run.usage` is emitted but the panel ignores it and re-reads usage from IDB after `run.done`.
- `deleteMessage` does not clean up attachments.
- Deleting a conversation while it is streaming (the per-row trash button) leaves the engine appending to a deleted row. `clearAllData` guards against this via `runningConversationIds()`; the single delete does not.
- `fitBudget` is a character estimate, not a token count.

## Style

- Comments explain *why*, not *what*. Don't narrate code.
- Prefer small functions and explicit types over clever abstractions. This is a one-person codebase; readability wins.
- When you fix a bug, check whether the same mistake exists in another execution context (see the table above).
- Anything security-relevant — CSP, `isTrusted`, plaintext keys, `<all_urls>` — is a deliberate trade-off documented in the README. Don't change it silently; change the README with it.
