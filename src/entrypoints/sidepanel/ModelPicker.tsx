import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { Check, ChevronDown, Search } from 'lucide-solid';
import { actions, enabledProviders, modelsFor, state } from './store';
import { t } from '@/i18n';

export function ModelPicker() {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal('');
  let root: HTMLDivElement | undefined;
  let search: HTMLInputElement | undefined;

  const current = createMemo(() => {
    const provider = enabledProviders().find((candidate) => candidate.id === state.activeConfigId);
    const model = modelsFor(state.activeConfigId).find((candidate) => candidate.id === state.activeModelId);
    return { provider, model };
  });

  const groups = createMemo(() => {
    const needle = query().trim().toLowerCase();
    return enabledProviders()
      .map((provider) => ({
        provider,
        models: modelsFor(provider.id).filter(
          (model) =>
            !needle ||
            model.name.toLowerCase().includes(needle) ||
            model.id.toLowerCase().includes(needle) ||
            provider.label.toLowerCase().includes(needle),
        ),
      }))
      .filter((group) => group.models.length > 0);
  });

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  const onPointerDown = (event: MouseEvent) => {
    if (root && !root.contains(event.target as Node)) close();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') close();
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
    <div ref={root} class="relative min-w-0">
      <button
        type="button"
        class="model-trigger"
        aria-haspopup="listbox"
        aria-expanded={open()}
        onClick={() => {
          setOpen((value) => !value);
          queueMicrotask(() => search?.focus());
        }}
      >
        <span class="truncate">{current().model?.name ?? t('chat.selectModel')}</span>
        <ChevronDown size={14} class="shrink-0 opacity-70" />
      </button>

      <Show when={open()}>
        <div class="dropdown-panel bottom-full mb-1 left-0 w-[290px]" role="listbox">
          <div class="sticky top-0 mb-1 bg-[var(--panel)] pb-1">
            <div class="flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1">
              <Search size={13} class="shrink-0 text-[var(--muted)]" />
              <input
                ref={search}
                class="min-w-0 flex-1 bg-transparent text-[12px] outline-none"
                placeholder={t('chat.searchModels')}
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  const firstGroup = groups()[0];
                  const firstModel = firstGroup?.models[0];
                  if (!firstGroup || !firstModel) return;
                  actions.selectModel(firstGroup.provider.id, firstModel.id);
                  close();
                }}
              />
            </div>
          </div>

          <div class="max-h-[280px] overflow-y-auto">
            <Show
              when={groups().length > 0}
              fallback={<p class="px-2 py-3 text-[12px] text-[var(--muted)]">{t('chat.noModels')}</p>}
            >
              <For each={groups()}>
                {(group) => (
                  <div class="mb-1">
                    <div class="px-2 py-0.5 text-[10px] uppercase tracking-wide text-[var(--muted)]">
                      {group.provider.label}
                    </div>
                    <For each={group.models}>
                      {(model) => {
                        const active = () =>
                          group.provider.id === state.activeConfigId && model.id === state.activeModelId;
                        return (
                          <button
                            type="button"
                            role="option"
                            aria-selected={active()}
                            class={`dropdown-item ${active() ? 'is-active' : ''}`}
                            onClick={() => {
                              actions.selectModel(group.provider.id, model.id);
                              close();
                            }}
                          >
                            <span class="truncate">{model.name}</span>
                            <Show when={active()}>
                              <Check size={14} class="ml-auto shrink-0" />
                            </Show>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
