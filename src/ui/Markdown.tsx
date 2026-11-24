import { createSignal } from 'solid-js';
import MarkdownRender, { type NodeComponentProps } from 'markstream-solid';
import { highlightCode } from './highlight';
import { t } from '@/i18n';

interface CodeNode {
  code?: string;
  raw?: string;
  language?: string;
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
    <div class="my-2 overflow-hidden rounded-lg border border-[var(--border)]">
      <div class="flex items-center justify-between bg-[var(--panel-2)] px-3 py-1 text-[11px] text-[var(--muted)]">
        <span>{language() || 'text'}</span>
        <button type="button" class="btn btn-ghost btn-icon text-[11px]" onClick={copy}>
          {copied() ? t('copy.copied') : t('copy.copy')}
        </button>
      </div>
      <pre class="m-0 overflow-x-auto bg-[#0d1117] p-3 text-[12px] leading-relaxed text-[#e6edf3]">
        <code class="hljs" innerHTML={highlightCode(code(), language())} />
      </pre>
    </div>
  );
}

export function Markdown(props: { content: string; final: boolean }) {
  return (
    <div class="markstream-solid markdown-body text-[13.5px]">
      <MarkdownRender
        mode="chat"
        content={props.content}
        final={props.final}
        customComponents={{ code_block: CodeBlock }}
      />
    </div>
  );
}
