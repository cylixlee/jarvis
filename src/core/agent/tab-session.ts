import { browser } from 'wxt/browser';

export interface ToolReply {
  ok: boolean;
  text?: string;
  error?: string;
  image?: { data: string; mime: string };
}

/**
 * Tab selection plus the plumbing that reaches a page's content script. This is
 * the only module that holds `selectedTabId`, and because it lives in the
 * service worker it is disposable: a suspension resets the selection, the
 * caller falls back to the active tab.
 */

let selectedTabId: number | null = null;

export function selectedTab(): number | null {
  return selectedTabId;
}

export function selectTab(tabId: number | null): void {
  selectedTabId = tabId;
}

export async function resolveTab(value: unknown): Promise<number> {
  if (typeof value === 'number' && Number.isFinite(value)) {
    await browser.tabs.get(value);
    return value;
  }
  if (selectedTabId !== null) {
    try {
      await browser.tabs.get(selectedTabId);
      return selectedTabId;
    } catch {
      selectedTabId = null;
    }
  }
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) throw new Error('No active tab.');
  return tab.id;
}

const RESTRICTED = /^(chrome|edge|about|devtools|chrome-extension|moz-extension):/i;

export async function assertControllable(tabId: number): Promise<void> {
  const tab = await browser.tabs.get(tabId);
  const url = tab.url ?? '';
  if (
    RESTRICTED.test(url) ||
    /^https:\/\/chromewebstore\.google\.com/i.test(url) ||
    /^https:\/\/chrome\.google\.com\/webstore/i.test(url) ||
    /\.pdf($|[?#])/i.test(url)
  ) {
    throw new Error(`This tab cannot be controlled: ${url}`);
  }
}

async function ping(tabId: number): Promise<boolean> {
  try {
    const reply = (await browser.tabs.sendMessage(tabId, { type: 'jarvis:ping' })) as
      | { ok?: boolean }
      | undefined;
    return Boolean(reply?.ok);
  } catch {
    return false;
  }
}

async function contentScriptFile(): Promise<string> {
  const manifest = browser.runtime.getManifest();
  return manifest.content_scripts?.[0]?.js?.[0] ?? 'content-scripts/content.js';
}

let scriptFile: Promise<string> | null = null;

async function injectContentScript(tabId: number): Promise<void> {
  try {
    const file = await (scriptFile ??= contentScriptFile());
    await browser.scripting.executeScript({ target: { tabId }, files: [file as never] });
  } catch {
    // Injection is best-effort; declarative injection may still win the race.
  }
}

/** Content scripts inject at document_idle, which can land after the tab reports "complete". */
export async function ensurePageReady(tabId: number, timeout = 15_000): Promise<void> {
  const started = Date.now();
  let injected = false;
  while (Date.now() - started < timeout) {
    if (await ping(tabId)) return;
    if (!injected && Date.now() - started > 2_000) {
      injected = true;
      await injectContentScript(tabId);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    'The page is still loading, or its content script is not available. Wait a moment and retry.',
  );
}

export async function sendToPage(
  tabId: number,
  cmd: string,
  args: Record<string, unknown>,
): Promise<ToolReply> {
  try {
    await assertControllable(tabId);
    await ensurePageReady(tabId);
    const reply = (await browser.tabs.sendMessage(tabId, {
      type: 'jarvis:tool',
      cmd,
      args,
    })) as ToolReply | undefined;
    return reply ?? { ok: false, error: 'The page did not answer.' };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function waitForLoad(tabId: number, timeout = 30_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const tab = await browser.tabs.get(tabId);
      if (tab.status === 'complete') return;
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export async function pagesText(selected: number): Promise<string> {
  const tabs = await browser.tabs.query({});
  const lines = ['## Pages'];
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    const flags = [tab.id === selected ? 'selected' : '', tab.active ? 'active' : '']
      .filter(Boolean)
      .join(', ');
    lines.push(
      `${tab.id}: ${tab.title || '(untitled)'}${flags ? ` [${flags}]` : ''}\n   ${tab.url ?? ''}`,
    );
  }
  return lines.join('\n');
}
