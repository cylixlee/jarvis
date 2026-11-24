import { browser } from 'wxt/browser';
import { headClip, type ContentMessage, type PageExtractPayload } from '@/core/page-bridge';

export interface PageHandlers {
  onReady: (info: { supported: boolean; url: string; title: string }) => void;
  onPage: (payload: PageExtractPayload) => void;
  onSelection: (text: string) => void;
}

/**
 * Connects to the content script of the active tab. Returns a cleanup function.
 * Fails soft: pages without our content script simply report `supported: false`.
 */
export async function connectPage(
  handlers: PageHandlers,
  options: { extract: boolean } = { extract: true },
): Promise<() => void> {
  const noop = () => {};

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/i.test(tab.url)) {
    handlers.onReady({ supported: false, url: tab?.url ?? '', title: tab?.title ?? '' });
    return noop;
  }

  let port: ReturnType<typeof browser.tabs.connect>;
  try {
    port = browser.tabs.connect(tab.id, { name: 'jarvis:page' });
  } catch {
    handlers.onReady({ supported: false, url: tab.url, title: tab.title ?? '' });
    return noop;
  }

  let disposed = false;
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    try {
      port.disconnect();
    } catch {
      // Already gone.
    }
  };

  port.onMessage.addListener((message: ContentMessage) => {
    if (message.type === 'ready') {
      handlers.onReady({ supported: message.supported, url: message.url, title: message.title });
      return;
    }
    if (message.type === 'page') {
      handlers.onPage(message);
      return;
    }
    if (message.type === 'selection') {
      handlers.onSelection(message.text);
    }
  });

  port.onDisconnect.addListener(() => {
    if (disposed) return;
    disposed = true;
    handlers.onReady({ supported: false, url: '', title: '' });
  });

  try {
    if (options.extract) port.postMessage({ type: 'extract', mode: 'article' });
  } catch {
    // Content script went away between connect and post.
  }

  return cleanup;
}

export async function htmlToMarkdown(
  html: string,
  fallback: string,
  maxChars: number,
): Promise<{ text: string; truncated: boolean }> {
  let text = fallback;
  if (html.trim()) {
    try {
      const { default: TurndownService } = await import('turndown');
      const turndown = new TurndownService({
        headingStyle: 'atx',
        codeBlockStyle: 'fenced',
        bulletListMarker: '-',
      });
      turndown.remove(['script', 'style', 'noscript']);
      const markdown = turndown.turndown(html).trim();
      if (markdown) text = markdown;
    } catch {
      // Keep the plain-text fallback.
    }
  }
  return headClip(text.trim(), maxChars);
}
