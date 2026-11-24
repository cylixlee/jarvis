import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';

const OFFSCREEN_PATH = '/offscreen.html';

async function ensureEngine(): Promise<void> {
  const offscreenUrl = browser.runtime.getURL(OFFSCREEN_PATH);
  if (typeof browser.runtime.getContexts === 'function') {
    const contexts = await browser.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    if (contexts.length > 0) return;
  }
  try {
    await browser.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['WORKERS'],
      justification: 'Run long-lived LLM streams outside the service worker lifecycle.',
    });
  } catch (error) {
    // A concurrent caller may have created it first; that is fine.
    const message = error instanceof Error ? error.message : String(error);
    if (!/single offscreen|already/i.test(message)) throw error;
  }
}

async function captureVisible(): Promise<{ ok: boolean; dataUrl?: string; error?: string }> {
  try {
    const dataUrl = await browser.tabs.captureVisibleTab({ format: 'png' });
    return { ok: true, dataUrl };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

interface ToolReply {
  ok: boolean;
  text?: string;
  error?: string;
  image?: { data: string; mime: string };
}

function fail(error: unknown): ToolReply {
  return { ok: false, error: error instanceof Error ? error.message : String(error) };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveTabId(value: unknown): Promise<number> {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) throw new Error('No active tab.');
  return tab.id;
}

async function waitForLoad(tabId: number, timeout = 15_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const tab = await browser.tabs.get(tabId);
      if (tab.status === 'complete') return;
    } catch {
      return;
    }
    await sleep(200);
  }
}

async function sendToPage(tabId: number, cmd: string, args: Record<string, unknown>): Promise<ToolReply> {
  try {
    const reply = (await browser.tabs.sendMessage(tabId, { type: 'jarvis:tool', cmd, args })) as
      | ToolReply
      | undefined;
    return reply ?? { ok: false, error: 'The page did not answer.' };
  } catch (error) {
    return {
      ok: false,
      error: `This tab cannot be controlled: ${
        error instanceof Error ? error.message : String(error)
      }. Chrome internal pages, the Web Store and PDFs are off limits.`,
    };
  }
}

async function runTabTool(name: string, args: Record<string, unknown>): Promise<ToolReply> {
  try {
    switch (name) {
      case 'list_pages': {
        const tabs = await browser.tabs.query({});
        const [active] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
        const lines = tabs
          .filter((tab) => tab.id !== undefined)
          .map(
            (tab) =>
              `pageId=${tab.id}${tab.id === active?.id ? ' (active)' : ''} ${JSON.stringify(
                tab.title ?? '',
              )} ${tab.url ?? ''}`,
          );
        return { ok: true, text: lines.join('\n') || 'No tabs.' };
      }
      case 'select_page': {
        const tabId = await resolveTabId(args.pageId);
        const tab = await browser.tabs.update(tabId, { active: true });
        if (!tab) throw new Error(`Tab ${tabId} is gone.`);
        if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
        return { ok: true, text: `Switched to pageId=${tabId} ${JSON.stringify(tab.title ?? '')}.` };
      }
      case 'new_page': {
        const tab = await browser.tabs.create({ url: String(args.url ?? '') });
        if (!tab) throw new Error('Could not open a tab.');
        if (tab.id !== undefined) await waitForLoad(tab.id);
        return { ok: true, text: `Opened pageId=${tab.id} ${tab.url ?? ''}.` };
      }
      case 'close_page': {
        const tabId = await resolveTabId(args.pageId);
        await browser.tabs.remove(tabId);
        return { ok: true, text: `Closed pageId=${tabId}.` };
      }
      case 'navigate_page': {
        const tabId = await resolveTabId(args.pageId);
        const tab = await browser.tabs.update(tabId, { url: String(args.url ?? '') });
        if (!tab) throw new Error(`Tab ${tabId} is gone.`);
        await waitForLoad(tabId);
        return { ok: true, text: `Navigated pageId=${tabId} to ${tab.url ?? ''}.` };
      }
      case 'take_screenshot': {
        const tabId = await resolveTabId(args.pageId);
        const tab = await browser.tabs.update(tabId, { active: true });
        if (!tab) throw new Error(`Tab ${tabId} is gone.`);
        if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
        await sleep(300);
        const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        const comma = dataUrl.indexOf(',');
        return {
          ok: true,
          text: `Screenshot of pageId=${tabId} (${tab.url ?? ''}).`,
          image: { data: dataUrl.slice(comma + 1), mime: 'image/png' },
        };
      }
      default:
        return sendToPage(await resolveTabId(args.pageId), name, args);
    }
  } catch (error) {
    return fail(error);
  }
}

export default defineBackground(() => {
  const menuId = 'jarvis-open';

  const configure = () => {
    void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
    browser.contextMenus.removeAll(() => {
      browser.contextMenus.create({
        id: menuId,
        title: browser.i18n.getMessage('actionTitle') || 'Open Jarvis',
        contexts: ['page', 'selection', 'link'],
      });
    });
  };

  browser.runtime.onInstalled.addListener(configure);
  browser.runtime.onStartup.addListener(configure);
  configure();

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== menuId || tab?.windowId === undefined) return;
    // Must be synchronous with the click to keep the user gesture.
    void browser.sidePanel.open({ windowId: tab.windowId });
  });

  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const type = (message as { type?: string } | undefined)?.type;
    if (!type) return;

    if (type === 'engine.ensure') {
      ensureEngine().then(
        () => sendResponse({ ok: true }),
        (error: unknown) =>
          sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }),
      );
      return true;
    }

    if (type === 'capture.visible') {
      captureVisible().then(sendResponse);
      return true;
    }

    if (type === 'tool.call') {
      const { name, args } = message as { name?: string; args?: Record<string, unknown> };
      runTabTool(String(name ?? ''), args ?? {}).then(sendResponse);
      return true;
    }

    return;
  });
});
