import { For, Show, createEffect, createResource, createSignal } from 'solid-js';
import type { ChatMessage, ImagePart, PagePart } from '@/core/types';
import { getAttachment } from '@/core/storage/repos';
import { Markdown } from '@/ui/Markdown';
import { formatNumber, t } from '@/i18n';
import { actions, pathMessages, siblingsOf, state } from './store';

function textOf(message: ChatMessage): string {
  return message.parts
    .filter((part) => part.type === 'text')
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n\n');
}

function ImageThumb(props: { part: ImagePart }) {
  const [url] = createResource(
    () => props.part.attachmentId,
    async (id) => {
      const attachment = await getAttachment(id);
      return attachment ? URL.createObjectURL(attachment.blob) : null;
    },
  );
  return (
    <Show when={url()}>
      <img
        src={url() ?? ''}
        alt={props.part.name ?? 'image'}
        class="max-h-40 rounded-lg border border-[var(--border)]"
      />
    </Show>
  );
}

function PageChip(props: { part: PagePart }) {
  return (
    <div class="mb-1 flex items-center gap-1 text-[11px] text-[var(--muted)]">
      <span class="chip">
        <span title={props.part.url}>📄 {props.part.title}</span>
      </span>
      <span>
        {t('chat.pageChars', { chars: formatNumber(props.part.chars) })}
        {props.part.truncated ? ` · ${t('chat.pageTruncated')}` : ''}
      </span>
    </div>
  );
}

function SiblingSwitch(props: { message: ChatMessage }) {
  const siblings = () => siblingsOf(props.message);
  const index = () => siblings().findIndex((sibling) => sibling.id === props.message.id);
  return (
    <Show when={siblings().length > 1}>
      <div class="mb-1 flex items-center gap-1 text-[11px] text-[var(--muted)]">
        <button
          type="button"
          class="btn btn-ghost btn-icon"
          disabled={index() <= 0}
          onClick={() => actions.switchSibling(props.message.id, siblings()[index() - 1]!.id)}
        >
          ‹
        </button>
        <span>{t('chat.siblings', { index: index() + 1, total: siblings().length })}</span>
        <button
          type="button"
          class="btn btn-ghost btn-icon"
          disabled={index() >= siblings().length - 1}
          onClick={() => actions.switchSibling(props.message.id, siblings()[index() + 1]!.id)}
        >
          ›
        </button>
      </div>
    </Show>
  );
}

function MessageItem(props: { message: ChatMessage; streaming: boolean }) {
  const [editing, setEditing] = createSignal(false);
  const [draft, setDraft] = createSignal('');
  const isUser = () => props.message.role === 'user';
  const text = () => textOf(props.message);
  const thinking = () =>
    props.message.parts
      .filter((part) => part.type === 'thinking')
      .map((part) => (part.type === 'thinking' ? part.text : ''))
      .join('');

  const startEdit = () => {
    setDraft(text());
    setEditing(true);
  };

  const copy = async () => {
    await navigator.clipboard.writeText(text());
    actions.setToast(t('common.copied'));
  };

  return (
    <div class={`flex flex-col ${isUser() ? 'items-end' : 'items-stretch'}`}>
      <SiblingSwitch message={props.message} />

      <div class={isUser() ? 'max-w-[92%]' : 'w-full'}>
        <Show when={isUser()}>
          <div class="rounded-2xl rounded-br-sm bg-[var(--user-bubble)] px-3 py-2">
            <For each={props.message.parts}>
              {(part) => {
                if (part.type === 'page') return <PageChip part={part} />;
                if (part.type === 'image') return <ImageThumb part={part} />;
                return null;
              }}
            </For>
            <Show
              when={editing()}
              fallback={<div class="whitespace-pre-wrap break-words">{text()}</div>}
            >
              <textarea
                class="input min-h-[80px] resize-y"
                value={draft()}
                onInput={(event) => setDraft(event.currentTarget.value)}
              />
            </Show>
          </div>
        </Show>

        <Show when={!isUser()}>
          <Show when={thinking()}>
            <details class="mb-1 rounded-lg border border-[var(--border)] bg-[var(--panel)] px-2 py-1 text-[12px] text-[var(--muted)]">
              <summary class="cursor-pointer select-none">thinking</summary>
              <div class="mt-1 whitespace-pre-wrap">{thinking()}</div>
            </details>
          </Show>
          <Show
            when={text()}
            fallback={
              <Show when={props.streaming}>
                <div class="flex items-center gap-2 py-2 text-[13px] text-[var(--muted)]">
                  <span class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  {t('common.loading')}
                </div>
              </Show>
            }
          >
            <Markdown content={text()} final={!props.streaming} />
          </Show>
        </Show>
      </div>

      <Show when={props.message.status === 'error' && props.message.error}>
        <div class="mt-1 w-full rounded-lg border border-[var(--danger)] px-2 py-1 text-[12px] text-[var(--danger)]">
          {props.message.error?.message}
        </div>
      </Show>
      <Show when={props.message.status === 'interrupted'}>
        <div class="mt-1 w-full text-[12px] text-[var(--muted)]">{t('chat.interrupted')}</div>
      </Show>

      <div class="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-[var(--muted)]">
        <Show when={!props.streaming}>
          <button type="button" class="btn btn-ghost btn-icon" title={t('common.copy')} onClick={copy}>
            ⧉
          </button>
          <Show when={isUser() && !editing()}>
            <button type="button" class="btn btn-ghost btn-icon" title={t('chat.editMessage')} onClick={startEdit}>
              ✎
            </button>
          </Show>
          <Show when={!isUser()}>
            <button
              type="button"
              class="btn btn-ghost btn-icon"
              title={t('chat.regenerate')}
              onClick={() => actions.regenerate(props.message.id)}
            >
              ↻
            </button>
          </Show>
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            title={t('chat.branch')}
            onClick={() => void actions.branchFrom(props.message.id)}
          >
            ⑃
          </button>
        </Show>

        <Show when={editing()}>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => {
              void actions.editUserMessage(props.message.id, draft());
              setEditing(false);
            }}
          >
            {t('common.save')}
          </button>
          <button type="button" class="btn" onClick={() => setEditing(false)}>
            {t('common.cancel')}
          </button>
        </Show>

        <Show when={state.settings.showUsage && props.message.usage}>
          <span class="ml-1">
            {t('chat.tokens', {
              input: formatNumber(props.message.usage?.input ?? 0),
              output: formatNumber(props.message.usage?.output ?? 0),
            })}
            <Show when={(props.message.usage?.cost ?? 0) > 0}>
              {` · ${t('chat.cost', { cost: (props.message.usage?.cost ?? 0).toFixed(4) })}`}
            </Show>
          </span>
        </Show>
      </div>
    </div>
  );
}

export function MessageList() {
  let scroller: HTMLDivElement | undefined;

  createEffect(() => {
    const messages = pathMessages();
    const last = messages[messages.length - 1];
    const length = last ? last.parts.reduce((total, part) => total + JSON.stringify(part).length, 0) : 0;
    if (messages.length === 0 && length === 0) return;
    queueMicrotask(() => {
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
  });

  return (
    <div ref={scroller} class="flex-1 overflow-y-auto px-3 py-4">
      <Show when={pathMessages().length === 0}>
        <div class="flex flex-col items-center justify-center gap-1 py-12 text-center">
          <div class="text-[15px] font-semibold">{t('chat.emptyTitle')}</div>
          <div class="max-w-[260px] text-[12px] text-[var(--muted)]">{t('chat.emptyHint')}</div>
        </div>
      </Show>
      <div class="flex flex-col gap-4">
        <For each={pathMessages()}>
          {(message) => (
            <MessageItem
              message={message}
              streaming={state.streaming?.messageId === message.id}
            />
          )}
        </For>
        <Show when={state.pending && !state.streaming?.messageId}>
          <div class="flex items-center gap-2 text-[13px] text-[var(--muted)]">
            <span class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
            {t('common.loading')}
          </div>
        </Show>
      </div>
    </div>
  );
}
