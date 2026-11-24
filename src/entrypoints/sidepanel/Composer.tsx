import { For, Show, createEffect } from 'solid-js';
import { actions, enabledProviders, modelsFor, state } from './store';
import { formatNumber, t } from '@/i18n';

export function Composer() {
  let textarea: HTMLTextAreaElement | undefined;
  let fileInput: HTMLInputElement | undefined;

  createEffect(() => {
    const value = state.draft;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 220)}px`;
    void value;
  });

  const busy = () => Boolean(state.streaming) || state.pending;
  const canSend = () => state.draft.trim().length > 0 && !busy();

  const submit = async () => {
    if (!canSend()) return;
    await actions.send(state.draft);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    const modifier = event.metaKey || event.ctrlKey;
    const shouldSend = state.settings.sendKey === 'enter' ? !event.shiftKey && !modifier : modifier;
    if (!shouldSend) return;
    event.preventDefault();
    void submit();
  };

  const applySelectionAction = (template: string) => {
    const prompt = template
      .replaceAll('{{selection}}', state.selection)
      .replaceAll('{{title}}', state.page?.title ?? '')
      .replaceAll('{{url}}', state.page?.url ?? '');
    if (state.settings.selectionAutoSend) {
      void actions.send(prompt);
      return;
    }
    actions.setDraft(state.draft.trim() ? `${state.draft}\n\n${prompt}` : prompt);
    textarea?.focus();
  };

  const selectedValue = () => `${state.activeConfigId}::${state.activeModelId}`;

  return (
    <div class="border-t border-[var(--border)] bg-[var(--panel)] px-3 py-2">
      <div class="mb-1 flex flex-wrap items-center gap-1">
        <Show
          when={state.page}
          fallback={
            <Show
              when={state.pageSupported}
              fallback={
                <span class="text-[11px] text-[var(--muted)]">{t('chat.pageUnsupported')}</span>
              }
            >
              <button type="button" class="btn btn-ghost text-[11px]" onClick={() => actions.attachPage()}>
                📄 {t('chat.attachPage')}
              </button>
            </Show>
          }
        >
          <span class="chip">
            <span title={state.page?.url}>{state.page?.title}</span>
            <span class="opacity-70">
              {t('chat.pageChars', { chars: formatNumber(state.page?.chars ?? 0) })}
            </span>
            <button
              type="button"
              class="btn btn-ghost btn-icon p-0 text-[11px]"
              title={t('chat.removePage')}
              onClick={() => actions.detachPage()}
            >
              ×
            </button>
          </span>
        </Show>

        <Show when={state.selection.trim().length > 0}>
          <span class="chip">
            <span>{t('chat.selection', { chars: formatNumber(state.selection.length) })}</span>
          </span>
          <For each={state.settings.selectionActions}>
            {(action) => (
              <button
                type="button"
                class="btn btn-ghost text-[11px]"
                onClick={() => applySelectionAction(action.promptTemplate)}
              >
                {action.label}
              </button>
            )}
          </For>
        </Show>
      </div>

      <Show when={state.images.length > 0}>
        <div class="mb-1 flex flex-wrap gap-1">
          <For each={state.images}>
            {(image) => (
              <div class="relative">
                <img
                  src={URL.createObjectURL(image.blob)}
                  alt={image.name ?? ''}
                  class="h-14 w-14 rounded-lg border border-[var(--border)] object-cover"
                />
                <button
                  type="button"
                  class="absolute -right-1 -top-1 rounded-full bg-[var(--panel)] px-1 text-[11px] text-[var(--muted)] shadow"
                  onClick={() => actions.removeImage(image.id)}
                >
                  ×
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      <div class="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-2 focus-within:border-[var(--accent)]">
        <textarea
          ref={textarea}
          class="block max-h-[220px] min-h-[44px] w-full resize-none bg-transparent px-1 text-[13.5px] outline-none"
          placeholder={t('chat.placeholder')}
          value={state.draft}
          onInput={(event) => actions.setDraft(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData?.files ?? []);
            if (files.length > 0) {
              event.preventDefault();
              actions.addImages(files);
            }
          }}
        />

        <div class="mt-1 flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-1">
            <select
              class="input max-w-[180px] truncate py-1 text-[11px]"
              value={selectedValue()}
              onChange={(event) => {
                const [configId, ...rest] = event.currentTarget.value.split('::');
                if (configId) actions.selectModel(configId, rest.join('::'));
              }}
            >
              <Show when={enabledProviders().length === 0}>
                <option value="">{t('chat.noProvider')}</option>
              </Show>
              <For each={enabledProviders()}>
                {(provider) => (
                  <optgroup label={provider.label}>
                    <For each={modelsFor(provider.id)}>
                      {(model) => (
                        <option value={`${provider.id}::${model.id}`}>{model.name}</option>
                      )}
                    </For>
                  </optgroup>
                )}
              </For>
            </select>

            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              class="hidden"
              onChange={(event) => {
                actions.addImages(Array.from(event.currentTarget.files ?? []));
                event.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              class="btn btn-ghost btn-icon"
              title={t('chat.attachImage')}
              onClick={() => fileInput?.click()}
            >
              ＋
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-icon"
              title={t('chat.screenshot')}
              onClick={() => void actions.captureScreenshot()}
            >
              📷
            </button>
          </div>

          <Show
            when={busy()}
            fallback={
              <button type="button" class="btn btn-primary" disabled={!canSend()} onClick={() => void submit()}>
                {t('chat.send')}
              </button>
            }
          >
            <button type="button" class="btn" onClick={() => actions.abort()}>
              {t('chat.stop')}
            </button>
          </Show>
        </div>
      </div>
    </div>
  );
}
