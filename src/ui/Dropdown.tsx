import { For, Show, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { Check, ChevronDown } from 'lucide-solid';

export interface DropdownOption {
  value: string;
  label: string;
}

interface DropdownProps {
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  class?: string;
  align?: 'left' | 'right';
  upward?: boolean;
  disabled?: boolean;
  icon?: JSX.Element;
}

export function Dropdown(props: DropdownProps) {
  const [open, setOpen] = createSignal(false);
  let root: HTMLDivElement | undefined;

  const selected = () => props.options.find((option) => option.value === props.value);

  const onPointerDown = (event: MouseEvent) => {
    if (root && !root.contains(event.target as Node)) setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') setOpen(false);
  };

  onMount(() => {
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
  });
  onCleanup(() => {
    document.removeEventListener('mousedown', onPointerDown);
    document.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div ref={root} class={`relative ${props.class ?? ''}`}>
      <button
        type="button"
        class="dropdown-trigger"
        aria-label={props.ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open()}
        disabled={props.disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <span class="flex min-w-0 items-center gap-1.5">
          <Show when={props.icon}>{props.icon}</Show>
          <span class="truncate">{selected()?.label ?? props.placeholder ?? ''}</span>
        </span>
        <ChevronDown size={14} class="shrink-0 opacity-70" />
      </button>

      <Show when={open()}>
        <div
          class={`dropdown-panel ${props.upward ? 'bottom-full mb-1' : 'top-full mt-1'} ${
            props.align === 'right' ? 'right-0' : 'left-0'
          } ui-pop-in`}
          role="listbox"
        >
          <For each={props.options}>
            {(option) => (
              <button
                type="button"
                role="option"
                aria-selected={option.value === props.value}
                class={`dropdown-item ${option.value === props.value ? 'is-active' : ''}`}
                onClick={() => {
                  props.onChange(option.value);
                  setOpen(false);
                }}
              >
                <span class="truncate">{option.label}</span>
                <Show when={option.value === props.value}>
                  <Check size={14} class="ml-auto shrink-0" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
