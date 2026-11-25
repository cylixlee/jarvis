import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { Readability } from '@mozilla/readability';
import { loadSettings } from '@/core/storage/settings';
import { headClip, type ContentMessage, type PageCommand } from '@/core/page-bridge';
import { rectOf, takeSnapshot } from '@/core/agent/page-snapshot';
import { isPageTool, type PageToolName } from '@/core/agent/tool-specs';
import {
  click,
  drag,
  fill,
  fillForm,
  hover,
  pressKey,
  typeText,
  waitFor,
} from '@/core/agent/page-actions';

const MAX_HTML_CHARS = 400_000;
const MAX_SELECTION_CHARS = 8_000;

function debounce(fn: () => void, delay: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, delay);
  };
}

function blockContext(selection: string): string {
  const node = window.getSelection()?.anchorNode;
  const element = node instanceof Element ? node : node?.parentElement;
  if (!element) return '';
  const block = element.closest('p, li, blockquote, pre, td, article, section');
  const text = (block?.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text === selection) return '';
  const index = text.indexOf(selection.slice(0, 40));
  if (index < 0) return text.slice(0, 400);
  return text.slice(Math.max(0, index - 200), index + selection.length + 200);
}

function extractArticle(): { title: string; html: string; text: string } {
  let title = document.title;
  let html = '';
  let text = '';
  try {
    const clone = document.cloneNode(true) as Document;
    const article = new Readability(clone, { charThreshold: 200 }).parse();
    if (article) {
      title = article.title || document.title;
      html = article.content ?? '';
      text = article.textContent ?? '';
    }
  } catch {
    // Fall back to the raw page text below.
  }
  if (!text.trim()) text = document.body?.innerText ?? '';
  return { title, html, text };
}

function extractSelection(): { title: string; html: string; text: string } {
  const selection = (window.getSelection()?.toString() ?? '').trim();
  const context = blockContext(selection);
  return {
    title: document.title,
    html: '',
    text: context ? `${selection}\n\n---\nContext: ${context}` : selection,
  };
}

function hostBlocked(blocklist: string[]): boolean {
  const host = location.hostname.toLowerCase();
  return blocklist.some((entry) => {
    const clean = entry.trim().toLowerCase();
    return clean.length > 0 && (host === clean || host.endsWith(`.${clean}`));
  });
}

type ToolArgs = Record<string, unknown>;

/** Page-side commands: the agent tools plus two internal ones (history, rect). */
type PageCommandName = PageToolName | 'history' | 'rect';

function isPageCommand(cmd: string): cmd is PageCommandName {
  return cmd === 'history' || cmd === 'rect' || isPageTool(cmd);
}

// A map instead of a switch so a new page tool is a type error until it is handled.
const handlers: Record<PageCommandName, (args: ToolArgs) => string | Promise<string>> = {
  take_snapshot: (args) => takeSnapshot(Boolean(args.verbose)),
  rect: (args) => JSON.stringify(rectOf(String(args.uid ?? ''))),
  click: (args) => click(String(args.uid ?? ''), Boolean(args.dblClick)),
  hover: (args) => hover(String(args.uid ?? '')),
  fill: (args) => fill(String(args.uid ?? ''), String(args.value ?? '')),
  fill_form: (args) =>
    fillForm(
      (Array.isArray(args.elements) ? args.elements : []) as Array<{ uid: string; value: string }>,
    ),
  type_text: (args) =>
    typeText(String(args.text ?? ''), args.submitKey ? String(args.submitKey) : undefined),
  press_key: (args) => pressKey(String(args.key ?? '')),
  drag: (args) =>
    drag(String(args.from_uid ?? args.fromUid ?? ''), String(args.to_uid ?? args.toUid ?? '')),
  wait_for: (args) => {
    const texts = Array.isArray(args.text) ? (args.text as string[]) : [String(args.text ?? '')];
    return waitFor(texts, Number(args.timeout) || 10_000, Boolean(args.visible));
  },
  history: (args) => {
    const direction = String(args.direction ?? '');
    if (direction === 'back') history.back();
    else history.forward();
    return `History ${direction} requested.`;
  },
};

async function runPageTool(cmd: string, args: ToolArgs): Promise<string> {
  if (!isPageCommand(cmd)) throw new Error(`Unknown tool ${cmd}`);
  return handlers[cmd](args);
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  allFrames: false,
  main() {
    // On-demand injection (see ensurePageReady) must not double-register.
    const flag = '__jarvisPageToolsInstalled';
    const holder = window as unknown as Record<string, unknown>;
    if (holder[flag]) return;
    holder[flag] = true;

    browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      const payload = message as
        | { type?: string; cmd?: string; args?: ToolArgs }
        | undefined;
      if (payload?.type === 'jarvis:ping') {
        sendResponse({ ok: true, text: 'pong' });
        return;
      }
      if (payload?.type !== 'jarvis:tool' || !payload.cmd) return;
      runPageTool(payload.cmd, payload.args ?? {}).then(
        (text) => sendResponse({ ok: true, text }),
        (error: unknown) =>
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
      );
      return true;
    });

    browser.runtime.onConnect.addListener((port) => {
      if (port.name !== 'jarvis:page') return;

      let disposed = false;
      let lastSelection = '';

      const post = (message: ContentMessage) => {
        if (disposed) return;
        try {
          port.postMessage(message);
        } catch {
          disposed = true;
        }
      };

      const reportSelection = debounce(() => {
        const text = (window.getSelection()?.toString() ?? '').trim().slice(0, MAX_SELECTION_CHARS);
        if (text === lastSelection) return;
        lastSelection = text;
        post({ type: 'selection', text });
      }, 300);

      document.addEventListener('selectionchange', reportSelection);

      port.onMessage.addListener((message: PageCommand) => {
        if (message?.type !== 'extract') return;
        void (async () => {
          const settings = await loadSettings().catch(() => null);
          const policy = settings?.pageContext;
          const supported = Boolean(policy?.enabled) && !hostBlocked(policy?.blocklist ?? []);
          if (!supported) {
            post({ type: 'ready', url: location.href, title: document.title, supported: false });
            return;
          }
          const maxChars = policy?.maxChars ?? 30_000;
          const extracted = message.mode === 'selection' ? extractSelection() : extractArticle();
          const clippedHtml = headClip(extracted.html, MAX_HTML_CHARS);
          const clippedText = headClip(extracted.text, maxChars);
          post({
            type: 'page',
            url: location.href,
            title: extracted.title || location.href,
            html: clippedHtml.text,
            text: clippedText.text,
            chars: extracted.text.length,
            truncated: clippedHtml.truncated || clippedText.truncated,
          });
        })();
      });

      port.onDisconnect.addListener(() => {
        disposed = true;
        document.removeEventListener('selectionchange', reportSelection);
      });

      void (async () => {
        const settings = await loadSettings().catch(() => null);
        const policy = settings?.pageContext;
        const supported = Boolean(policy?.enabled) && !hostBlocked(policy?.blocklist ?? []);
        post({ type: 'ready', url: location.href, title: document.title, supported });
      })();
    });
  },
});
