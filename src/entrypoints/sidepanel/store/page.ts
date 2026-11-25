import { connectPage, htmlToMarkdown } from '../pageContext';
import { state, setState } from './state';

/** The `jarvis:page` port: page extraction and text selection. */

let pageCleanup: (() => void) | null = null;

export async function connectPageBridge(forceExtract = false): Promise<void> {
  pageCleanup?.();
  pageCleanup = null;

  if (!state.settings.pageContext.enabled) {
    setState({ page: null, pageInfo: null, pageSupported: false, selection: '' });
    return;
  }

  const shouldExtract =
    forceExtract || (!state.pageSuspended && state.settings.pageContext.autoAttach);

  pageCleanup = await connectPage(
    {
      onReady: (info) => {
        setState({
          pageSupported: info.supported,
          pageInfo: info.supported ? { url: info.url, title: info.title } : null,
        });
        if (!info.supported) setState({ page: null, selection: '' });
      },
      onPage: (payload) => {
        if (!shouldExtract) return;
        void (async () => {
          const converted = await htmlToMarkdown(
            payload.html,
            payload.text,
            state.settings.pageContext.maxChars,
          );
          setState('page', {
            url: payload.url,
            title: payload.title,
            text: converted.text,
            truncated: payload.truncated || converted.truncated,
            chars: payload.chars,
          });
        })();
      },
      onSelection: (text) => {
        // Page attachment and text selection are mutually exclusive: starting a
        // selection drops the page so the selection actions become available.
        if (text.trim() && state.page) {
          setState({ page: null, pageSuspended: true, selection: text });
          return;
        }
        setState('selection', text);
      },
    },
    { extract: shouldExtract },
  );
}

export function commitPageChange(): void {
  pageCleanup?.();
  pageCleanup = null;
  setState({ page: null, selection: '', pageSupported: false });
}
