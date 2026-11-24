import { browser } from 'wxt/browser';

export interface ToolReply {
  ok: boolean;
  text?: string;
  error?: string;
  image?: { data: string; mime: string };
}

const PAGE_TOOLS = new Set([
  'take_snapshot',
  'click',
  'hover',
  'fill',
  'fill_form',
  'type_text',
  'press_key',
  'drag',
  'wait_for',
]);

/**
 * Runs in the page's MAIN world via chrome.scripting.executeScript, so the
 * page's own JS globals are visible (MV3 forbids eval in extension contexts).
 * Must stay self-contained: the browser serializes this function.
 */
function evaluateInPage(
  source: string,
  uids: string[],
  format: string,
): { __jarvisValue?: string; __jarvisError?: string } | Promise<{ __jarvisValue?: string; __jarvisError?: string }> {
  const elements: Element[] = [];
  for (const uid of uids) {
    const found = document.querySelector(`[data-jarvis-uid="${uid}"]`);
    if (!found) {
      return { __jarvisError: `No element with uid "${uid}". Take a new snapshot first.` };
    }
    elements.push(found);
  }
  try {
    const code = format === 'script' ? `(async () => { ${source}\n})()` : `(${source})`;
    const invocation = (0, eval)(code) as unknown;
    const value =
      format === 'script'
        ? invocation
        : (invocation as (...args: Element[]) => unknown)(...elements);
    return Promise.resolve(value).then(
      (resolved) => {
        if (resolved === undefined) return { __jarvisValue: 'undefined' };
        if (typeof resolved === 'string') return { __jarvisValue: resolved };
        try {
          return { __jarvisValue: JSON.stringify(resolved, null, 2) };
        } catch {
          return { __jarvisValue: String(resolved) };
        }
      },
      (error: unknown) => ({
        __jarvisError: String((error as Error | undefined)?.message ?? error),
      }),
    );
  } catch (error) {
    return { __jarvisError: String((error as Error | undefined)?.message ?? error) };
  }
}

let selectedTabId: number | null = null;

async function resolveTab(value: unknown): Promise<number> {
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

async function assertControllable(tabId: number): Promise<void> {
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

/** Content scripts inject at document_idle, which can land after the tab reports "complete". */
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
async function ensurePageReady(tabId: number, timeout = 15_000): Promise<void> {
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

async function sendToPage(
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

async function waitForLoad(tabId: number, timeout = 30_000): Promise<void> {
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

async function pagesText(selected: number): Promise<string> {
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

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image'));
    reader.readAsDataURL(blob);
  });
}

async function captureScreenshot(
  tabId: number,
  options: { uid?: string; format?: string; quality?: number },
): Promise<ToolReply> {
  const tab = await browser.tabs.update(tabId, { active: true });
  if (!tab) throw new Error(`Tab ${tabId} is gone.`);
  if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
  await new Promise((resolve) => setTimeout(resolve, 250));

  const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  if (!dataUrl) throw new Error('The browser refused to capture the tab.');

  let blob = await (await fetch(dataUrl)).blob();

  if (options.uid) {
    const rect = (await sendToPage(tabId, 'rect', { uid: options.uid })) as
      | { ok: boolean; text?: string; error?: string }
      | undefined;
    if (!rect?.ok || !rect.text) throw new Error(rect?.error ?? 'Could not locate the element.');
    const box = JSON.parse(rect.text) as { x: number; y: number; width: number; height: number; dpr: number };
    blob = await crop(blob, box);
  }

  const format = options.format ?? 'png';
  if (format !== 'png' || options.quality !== undefined) {
    blob = await convert(blob, format, options.quality);
  }

  return {
    ok: true,
    text: options.uid
      ? `Took a screenshot of node with uid "${options.uid}".`
      : "Took a screenshot of the current page's viewport.",
    image: { data: await blobToBase64(blob), mime: `image/${format}` },
  };
}

async function crop(
  blob: Blob,
  box: { x: number; y: number; width: number; height: number; dpr: number },
): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const dpr = box.dpr || 1;
  const width = Math.max(1, Math.min(bitmap.width - Math.max(0, box.x * dpr), box.width * dpr));
  const height = Math.max(1, Math.min(bitmap.height - Math.max(0, box.y * dpr), box.height * dpr));
  const canvas = new OffscreenCanvas(Math.round(width), Math.round(height));
  const context = canvas.getContext('2d');
  if (!context) return blob;
  context.drawImage(
    bitmap,
    Math.max(0, Math.round(box.x * dpr)),
    Math.max(0, Math.round(box.y * dpr)),
    Math.round(width),
    Math.round(height),
    0,
    0,
    Math.round(width),
    Math.round(height),
  );
  return canvas.convertToBlob({ type: 'image/png' });
}

async function convert(blob: Blob, format: string, quality?: number): Promise<Blob> {
  if (typeof OffscreenCanvas === 'undefined') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) return blob;
  context.drawImage(bitmap, 0, 0);
  return canvas.convertToBlob({
    type: `image/${format}`,
    ...(quality !== undefined ? { quality: quality / 100 } : {}),
  });
}

export async function runBrowserTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolReply> {
  try {
    switch (name) {
      case 'list_pages': {
        const selected = await resolveTab(undefined).catch(() => -1);
        return { ok: true, text: await pagesText(selected) };
      }
      case 'select_page': {
        const tabId = await resolveTab(Number(args.pageId));
        selectedTabId = tabId;
        if (args.bringToFront !== false) {
          const tab = await browser.tabs.update(tabId, { active: true });
          if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
        }
        return { ok: true, text: await pagesText(tabId) };
      }
      case 'new_page': {
        const tab = await browser.tabs.create({
          url: String(args.url ?? ''),
          active: !args.background,
        });
        if (!tab?.id) throw new Error('Could not open a tab.');
        selectedTabId = tab.id;
        await waitForLoad(tab.id, Number(args.timeout) || 30_000);
        await ensurePageReady(tab.id, Number(args.timeout) || 30_000).catch(() => undefined);
        return { ok: true, text: `Opened pageId=${tab.id} ${tab.url ?? ''}.` };
      }
      case 'close_page': {
        const tabId = await resolveTab(Number(args.pageId));
        await browser.tabs.remove(tabId);
        if (selectedTabId === tabId) selectedTabId = null;
        return { ok: true, text: await pagesText(selectedTabId ?? -1) };
      }
      case 'navigate_page': {
        const tabId = await resolveTab(args.pageId);
        const type = String(args.type ?? (args.url ? 'url' : ''));
        if (!type) throw new Error('Either URL or a type is required.');
        if (type === 'url') {
          if (!args.url) throw new Error('A URL is required for navigation of type=url.');
          await browser.tabs.update(tabId, { url: String(args.url) });
          await waitForLoad(tabId);
          await ensurePageReady(tabId).catch(() => undefined);
          return { ok: true, text: `Successfully navigated to ${args.url}.` };
        }
        if (type === 'reload') {
          await browser.tabs.reload(tabId, { bypassCache: Boolean(args.ignoreCache) });
          await waitForLoad(tabId);
          await ensurePageReady(tabId).catch(() => undefined);
          return { ok: true, text: 'Successfully reloaded the page.' };
        }
        const reply = await sendToPage(tabId, 'history', { direction: type });
        if (!reply.ok) return reply;
        await waitForLoad(tabId);
        return { ok: true, text: `Successfully navigated ${type}.` };
      }
      case 'wait_for': {
        const tabId = await resolveTab(args.pageId);
        const texts = Array.isArray(args.text) ? (args.text as string[]) : [String(args.text ?? '')];
        return sendToPage(tabId, 'wait_for', { text: texts, timeout: args.timeout, visible: args.visible });
      }
      case 'evaluate_script': {
        const tabId = await resolveTab(args.pageId);
        await assertControllable(tabId);
        await ensurePageReady(tabId);
        const results = await browser.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          args: [
            String(args.function ?? ''),
            Array.isArray(args.args) ? (args.args as string[]).map(String) : [],
            String(args.format ?? 'function'),
          ],
          func: evaluateInPage,
        });
        const result = results?.[0]?.result as
          | { __jarvisValue?: string; __jarvisError?: string }
          | undefined;
        if (!result) throw new Error('The page returned no result.');
        if (result.__jarvisError) throw new Error(result.__jarvisError);
        return { ok: true, text: result.__jarvisValue ?? '' };
      }
      case 'take_screenshot': {
        const tabId = await resolveTab(args.pageId);
        const note = args.fullPage
          ? ' Full-page capture is not available in this build; captured the visible viewport instead.'
          : '';
        const reply = await captureScreenshot(tabId, {
          uid: args.uid ? String(args.uid) : undefined,
          format: args.format ? String(args.format) : undefined,
          quality: typeof args.quality === 'number' ? args.quality : undefined,
        });
        return { ...reply, text: `${reply.text ?? ''}${note}` };
      }
      default:
        if (!PAGE_TOOLS.has(name)) return { ok: false, error: `Unknown tool "${name}".` };
        return sendToPage(await resolveTab(args.pageId), name, args);
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
