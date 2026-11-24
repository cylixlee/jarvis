import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { runBrowserTool } from '@/core/agent/actions';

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
      runBrowserTool(String(name ?? ''), args ?? {}).then(sendResponse);
      return true;
    }


    return;
  });
});
