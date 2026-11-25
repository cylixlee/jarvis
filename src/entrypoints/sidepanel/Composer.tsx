import { For, Show, createEffect, createMemo, onCleanup, onMount } from 'solid-js';
import { Camera, FileText, ImagePlus, MousePointer2, X } from 'lucide-solid';
import { selectionActionLabel } from '@/core/selection';
import { actions, activeRun, enabledProviders, state, type PendingImage } from './store';
import { ModelPicker } from './ModelPicker';
import { formatNumber, t } from '@/i18n';

/** Renders the blob through a URL that is revoked with the row. */
function ImagePreview(props: { image: PendingImage; onRemove: () => void }) {
  const url = createMemo(() => URL.createObjectURL(props.image.blob));
  onCleanup(() => URL.revokeObjectURL(url()));
  return (
    <div class="relative">
      <img
        src={url()}
        alt={props.image.name ?? ''}
        class="h-14 w-14 rounded-lg border border-[var(--border)] object-cover"
      />
      <button
        type="button"
        class="absolute -right-1 -top-1 rounded-full border border-[var(--border)] bg-[var(--panel)] p-0.5 text-[var(--muted)] shadow"
        onClick={props.onRemove}
      >
        <X size={11} />
      </button>
    </div>
  );
}

export function Composer() {
  let textarea: HTMLTextAreaElement | undefined;
  let fileInput: HTMLInputElement | undefined;

  const autosize = () => {
    if (!textarea) return;
    // Chrome lays the panel out at ~zero width before giving it its real size
    // (reliably so when it is opened by the keyboard command). At zero width
    // the placeholder wraps one character per line and inflates scrollHeight
    // past the clamp, so the empty box sticks at max height until a keystroke
    // re-runs this effect. Wait for a real width instead.
    if (textarea.clientWidth === 0) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 220)}px`;
  };

  createEffect(() => {
    void state.draft;
    autosize();
  });

  onMount(() => {
    autosize();

    // Re-measure when the panel gets its width or the user drags it wider /
    // narrower. Only width changes matter, which also keeps the observer from
    // feeding back into the height we just set.
    let width = textarea?.clientWidth ?? 0;
    const observer = new ResizeObserver(() => {
      if (!textarea || textarea.clientWidth === width) return;
      width = textarea.clientWidth;
      autosize();
    });
    if (textarea) observer.observe(textarea);
    onCleanup(() => observer.disconnect());
  });

  const busy = () => Boolean(activeRun());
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
      .replaceAll('{{title}}', state.pageInfo?.title ?? '')
      .replaceAll('{{url}}', state.pageInfo?.url ?? '');
    if (!prompt.trim()) return;
    // Selection actions go straight to the model; they are not drafts.
    void actions.send(prompt);
  };

  return (
    <div class="border-t border-[var(--border)] bg-[var(--panel)] px-3 py-2">
      <div class="mb-2 flex flex-col gap-1">
        <Show when={!state.page && state.selection.trim().length > 0}>
          <div class="flex">
            <span class="chip">
              {t('chat.selection', { chars: formatNumber(state.selection.length) })}
            </span>
          </div>
        </Show>

        <div class="flex flex-wrap items-center gap-1">
          <Show when={state.settings.browserControl}>
            <button
              type="button"
              class="action-pill is-active"
              title={t('chat.browserControlDisable')}
              onClick={() => void actions.toggleBrowserControl()}
            >
              <MousePointer2 size={11} />
              <span>{t('chat.browserControl')}</span>
              <X size={11} />
            </button>
          </Show>

          <Show when={state.page}>
            <span class="chip">
              <FileText size={11} />
              <span title={state.page?.url}>{state.page?.title}</span>
              <span class="shrink-0 whitespace-nowrap opacity-70">
                {t('chat.pageChars', { chars: formatNumber(state.page?.chars ?? 0) })}
              </span>
              <button
                type="button"
                class="flex shrink-0 items-center p-0 text-[var(--muted)] hover:text-[var(--fg)]"
                title={t('chat.removePage')}
                onClick={() => actions.detachPage()}
              >
                <X size={11} />
              </button>
            </span>
          </Show>

          <Show when={!state.page}>
            <Show
              when={state.selection.trim().length > 0}
              fallback={
                <Show
                  when={state.pageSupported}
                  fallback={
                    <span class="text-[11px] text-[var(--muted)]">{t('chat.pageUnsupported')}</span>
                  }
                >
                  <button type="button" class="action-pill" onClick={() => actions.attachPage()}>
                    {t('chat.attachPage')}
                  </button>
                </Show>
              }
            >
              <For each={state.settings.selectionActions}>
                {(action) => (
                  <button
                    type="button"
                    class="action-pill"
                    onClick={() => applySelectionAction(action.promptTemplate)}
                  >
                    {selectionActionLabel(action)}
                  </button>
                )}
              </For>
            </Show>
          </Show>
        </div>
      </div>

      <Show when={state.images.length > 0}>
        <div class="mb-1 flex flex-wrap gap-1">
          <For each={state.images}>
            {(image) => (
              <ImagePreview image={image} onRemove={() => actions.removeImage(image.id)} />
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
            <Show
              when={enabledProviders().length > 0}
              fallback={<span class="text-[11px] text-[var(--muted)]">{t('chat.noProvider')}</span>}
            >
              <ModelPicker />
            </Show>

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
              class="btn btn-ghost btn-icon h-7 w-7"
              title={t('chat.attachImage')}
              onClick={() => fileInput?.click()}
            >
              <ImagePlus size={15} />
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-icon h-7 w-7"
              title={t('chat.screenshot')}
              onClick={() => void actions.captureScreenshot()}
            >
              <Camera size={15} />
            </button>
            <button
              type="button"
              class={`btn btn-ghost btn-icon h-7 w-7 ${
                state.settings.browserControl ? 'tool-toggle-on' : ''
              }`}
              title={t('chat.browserControlHint')}
              aria-pressed={state.settings.browserControl}
              onClick={() => void actions.toggleBrowserControl()}
            >
              <MousePointer2 size={15} />
            </button>
          </div>

          <Show
            when={busy()}
            fallback={
              <button
                type="button"
                class="btn btn-primary h-7 shrink-0 px-3 text-[12px] font-medium"
                disabled={!canSend()}
                onClick={() => void submit()}
              >
                {t('chat.send')}
              </button>
            }
          >
            <button
              type="button"
              class="btn h-7 shrink-0 px-3 text-[12px] font-medium"
              onClick={() => actions.abort()}
            >
              {t('chat.stop')}
            </button>
          </Show>
        </div>
      </div>
    </div>
  );
}
