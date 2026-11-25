import { Show, type JSX } from 'solid-js';
import { AlertCircle, Check, ChevronRight } from 'lucide-solid';

export type RowState = 'running' | 'done' | 'error';

/** Codex-style trace row: one muted line, expands into a left-bordered block. */
export function TraceRow(props: {
  open: boolean;
  state: RowState;
  label: string;
  detail?: string;
  meta?: string;
  quietDone?: boolean;
  icon?: JSX.Element;
  onToggle: () => void;
  children?: JSX.Element;
}) {
  return (
    <div>
      <button
        type="button"
        class={`flex w-full items-center gap-1.5 rounded-md px-1 py-[3px] text-left text-[12px] transition-colors hover:bg-[var(--panel-2)] ${
          props.state === 'error' ? 'text-[var(--danger)]' : 'text-[var(--muted)] hover:text-[var(--fg)]'
        }`}
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        <span class="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
          <Show
            when={props.state === 'running'}
            fallback={
              <Show
                when={props.state === 'error'}
                fallback={
                  <Show when={props.icon} fallback={props.quietDone ? <span /> : <Check size={12} class="text-[var(--accent)]" />}>
                    {props.icon}
                  </Show>
                }
              >
                <AlertCircle size={12} />
              </Show>
            }
          >
            <span class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
          </Show>
        </span>
        <span class="shrink-0">
          <Show when={props.label} keyed>
            {(label) => <span class="trace-fade">{label}</span>}
          </Show>
        </span>
        <Show when={props.detail} keyed>
          {(detail) => <span class="trace-fade truncate text-[11.5px] opacity-70">{detail}</span>}
        </Show>
        <span class="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] opacity-60">
          <Show when={props.meta}>{props.meta}</Show>
          <ChevronRight
            size={12}
            class={`transition-transform duration-150 ${props.open ? 'rotate-90' : ''}`}
          />
        </span>
      </button>
      <Show when={props.open}>
        <div class="mt-0.5 mb-1 ml-[6px] border-l border-[var(--border)] pb-1 pl-2.5 text-[11.5px] text-[var(--muted)]">
          {props.children}
        </div>
      </Show>
    </div>
  );
}
