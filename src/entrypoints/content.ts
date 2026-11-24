import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { Readability } from '@mozilla/readability';
import { loadSettings } from '@/core/storage/settings';
import { headClip, type ContentMessage, type PageCommand } from '@/core/page-bridge';
import {
  runClick,
  runFill,
  runHover,
  runPressKey,
  runScroll,
  runSnapshot,
  runWaitFor,
} from '@/core/agent/page-tools';

const MAX_TOOL_TEXT_CHARS = 30_000;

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

async function runTool(cmd: string, args: Record<string, unknown>): Promise<string> {
  switch (cmd) {
    case 'take_snapshot':
      return runSnapshot();
    case 'get_page_text': {
      const extracted = extractArticle();
      const clipped = headClip(extracted.text.trim(), MAX_TOOL_TEXT_CHARS);
      return `${extracted.title}\n${location.href}\n\n${clipped.text}${
        clipped.truncated ? '\n\n(text truncated)' : ''
      }`;
    }
    case 'click':
      return runClick(String(args.ref ?? ''));
    case 'fill':
      return runFill(String(args.ref ?? ''), String(args.value ?? ''));
    case 'press_key':
      return runPressKey(String(args.key ?? ''));
    case 'hover':
      return runHover(String(args.ref ?? ''));
    case 'scroll':
      return runScroll(String(args.direction ?? 'down'), Number(args.amount) || undefined);
    case 'wait_for':
      return runWaitFor(
        typeof args.text === 'string' ? args.text : undefined,
        Number(args.ms) || undefined,
      );
    default:
      throw new Error(`Unknown tool ${cmd}`);
  }
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  allFrames: false,
  main() {
    browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      const payload = message as { type?: string; cmd?: string; args?: Record<string, unknown> } | undefined;
      if (payload?.type !== 'jarvis:tool' || !payload.cmd) return;
      runTool(payload.cmd, payload.args ?? {}).then(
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
