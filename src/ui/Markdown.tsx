import { createSignal, onCleanup, onMount } from 'solid-js';
import MarkdownRender, {
  type NodeComponentProps,
  enableKatex,
  enableMermaid,
} from 'markstream-solid';
import 'markstream-solid/index.css';
import 'katex/dist/katex.min.css';
import { highlightCode } from './highlight';
import { t } from '@/i18n';

// Configured here (not in main.tsx) so the markdown stack stays out of the
// initial bundle and only loads when the first message is rendered.
enableKatex(() => import('katex').then((module) => module.default));
enableMermaid(() => import('mermaid').then((module) => module.default));

interface CodeNode {
  code?: string;
  raw?: string;
  language?: string;
}

/**
 * markdown-it-task-lists wraps item text in `<label>` tokens. The client renderer
 * emits them as empty custom blocks and (in current markstream) loses the text
 * that follows, so drop the wrapper nodes before rendering.
 */
function stripTaskLabels(nodes: readonly unknown[]): unknown[] {
  return nodes
    .filter((node) => {
      const type = (node as { type?: string }).type;
      return type !== 'label_open' && type !== 'label_close';
    })
    .map((node) => {
      const record = node as Record<string, unknown>;
      if (Array.isArray(record.children)) {
        return { ...record, children: stripTaskLabels(record.children) };
      }
      if (Array.isArray(record.items)) {
        return { ...record, items: stripTaskLabels(record.items) };
      }
      return node;
    });
}

function CodeBlock(props: NodeComponentProps) {
  const node = props.node as unknown as CodeNode;
  const code = (): string => node.code ?? node.raw ?? '';
  const language = (): string => (node.language ?? '').trim();
  const [copied, setCopied] = createSignal(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code());
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard denied; nothing useful to do.
    }
  };

  return (
    <div class="jarvis-code my-2 overflow-hidden rounded-lg border border-[var(--border)]">
      <div class="flex items-center justify-between border-b border-[var(--border)] bg-[var(--panel-2)] px-3 py-1 text-[11px] text-[var(--muted)]">
        <span>{language() || 'text'}</span>
        <button type="button" class="btn btn-ghost btn-icon text-[11px]" onClick={copy}>
          {copied() ? t('copy.copied') : t('copy.copy')}
        </button>
      </div>
      <pre class="jarvis-code-pre">
        <code class="hljs" innerHTML={highlightCode(code(), language())} />
      </pre>
    </div>
  );
}

export function Markdown(props: { content: string; final: boolean }) {
  let root: HTMLDivElement | undefined;

  // markstream puts the footnote label in the node id (`fnref--<label>`) and
  // renders `[label]` in the reference. Mirror that label in the footnote body.
  // CSS counters cannot be used: `.footnote-node__content` has `contain: content`,
  // which scopes counters and resets them for every footnote.
  const labelFootnotes = () => {
    if (!root) return;
    const references = [...root.querySelectorAll<HTMLAnchorElement>('.footnote-link')].map((link) =>
      (link.textContent ?? '').replace(/[[\]]/g, '').trim(),
    );
    root.querySelectorAll<HTMLElement>('.footnote-node').forEach((node, index) => {
      const id = node.id ?? '';
      const fromId = id.startsWith('fnref--') ? id.slice('fnref--'.length) : '';
      node.dataset.footnoteLabel = fromId || references[index] || String(index + 1);
    });
  };

  onMount(() => {
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        labelFootnotes();
      });
    });
    if (root) {
      observer.observe(root, { childList: true, subtree: true });
      labelFootnotes();
    }
    onCleanup(() => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    });
  });

  // Anchor navigation (footnote references) has to scroll our inner container,
  // not the extension document, and must win against the message-list autoscroll.
  const onAnchorClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;
    const href = anchor.getAttribute('href');
    if (!href || href === '#') return;
    const id = decodeURIComponent(href.slice(1));

    let destination = root?.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`) ?? null;
    if (!destination) destination = document.getElementById(id);

    if (!destination && anchor.classList.contains('footnote-link')) {
      // Fallback: match by reference number when the renderer mints different ids.
      const index = Number(anchor.textContent?.replace(/\D/g, '')) - 1;
      const notes = root?.querySelectorAll<HTMLElement>('.footnote-node') ?? [];
      destination = notes[index] ?? null;
    }

    if (!destination) return;
    event.preventDefault();
    destination.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div
      ref={root}
      class="markstream-solid markdown-body text-[13.5px]"
      onClick={onAnchorClick}
    >
      <MarkdownRender
        mode="chat"
        content={props.content}
        final={props.final}
        customComponents={{ code_block: CodeBlock }}
        parseOptions={{ postTransformNodes: (nodes) => stripTaskLabels(nodes) as typeof nodes }}
      />
    </div>
  );
}
