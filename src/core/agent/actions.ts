import { browser } from 'wxt/browser';
import { captureScreenshot } from './screenshot';
import { evaluateScript } from './evaluate';
import {
  ensurePageReady,
  pagesText,
  resolveTab,
  selectTab,
  selectedTab,
  sendToPage,
  waitForLoad,
  type ToolReply,
} from './tab-session';

export type { ToolReply } from './tab-session';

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
        selectTab(tabId);
        if (args.bringToFront !== false) {
          const tab = await browser.tabs.update(tabId, { active: true });
          if (tab?.windowId !== undefined) {
            await browser.windows.update(tab.windowId, { focused: true });
          }
        }
        return { ok: true, text: await pagesText(tabId) };
      }
      case 'new_page': {
        const tab = await browser.tabs.create({
          url: String(args.url ?? ''),
          active: !args.background,
        });
        if (!tab?.id) throw new Error('Could not open a tab.');
        selectTab(tab.id);
        await waitForLoad(tab.id, Number(args.timeout) || 30_000);
        await ensurePageReady(tab.id, Number(args.timeout) || 30_000).catch(() => undefined);
        return { ok: true, text: `Opened pageId=${tab.id} ${tab.url ?? ''}.` };
      }
      case 'close_page': {
        const tabId = await resolveTab(Number(args.pageId));
        await browser.tabs.remove(tabId);
        if (selectedTab() === tabId) selectTab(null);
        return { ok: true, text: await pagesText(selectedTab() ?? -1) };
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
        return sendToPage(tabId, 'wait_for', {
          text: texts,
          timeout: args.timeout,
          visible: args.visible,
        });
      }
      case 'evaluate_script': {
        const tabId = await resolveTab(args.pageId);
        return { ok: true, text: await evaluateScript(tabId, args) };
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
