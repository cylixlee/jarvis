import { Show, createSignal } from 'solid-js';
import type { ToolPart } from '@/core/types';
import { toolLabel, toolSummary } from '@/core/agent/meta';
import { t } from '@/i18n';
import { TraceRow, type RowState } from './TraceRow';

export function ToolRow(props: { part: ToolPart }) {
  const [open, setOpen] = createSignal(false);
  const state = (): RowState => props.part.status;
  const args = () => {
    const entries = Object.entries(props.part.args).filter(([key]) => key !== 'pageId');
    if (entries.length === 0) return '';
    return JSON.stringify(Object.fromEntries(entries));
  };

  return (
    <TraceRow
      open={open()}
      state={state()}
      label={toolLabel(props.part.name)}
      detail={toolSummary(props.part.args)}
      meta={
        state() === 'running'
          ? t('chat.toolRunning')
          : state() === 'error'
            ? t('chat.toolFailed')
            : props.part.durationMs
              ? `${(props.part.durationMs / 1000).toFixed(1)}s`
              : ''
      }
      onToggle={() => setOpen((value) => !value)}
    >
      <Show when={args()}>
        <div class="selectable mb-1 break-all font-mono text-[11px] opacity-70">{args()}</div>
      </Show>
      <Show when={props.part.result}>
        <pre class="selectable max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px]">
          {props.part.result}
        </pre>
      </Show>
    </TraceRow>
  );
}
