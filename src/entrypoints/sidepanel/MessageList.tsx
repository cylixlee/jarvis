import {
  For,
  Show,
  Suspense,
  createEffect,
  createResource,
  createSignal,
  lazy,
  on,
  onCleanup,
  onMount,
} from 'solid-js';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  GitBranch,
  Pencil,
  RefreshCw,
  Wrench,
} from 'lucide-solid';
import type { ChatMessage, ImagePart, PagePart, ToolPart } from '@/core/types';
import { toolLabel, toolSummary } from '@/core/agent/meta';
import { getAttachment } from '@/core/storage/repos';
import { formatNumber, t } from '@/i18n';
import { actions, effectiveThinking, pathMessages, siblingsOf, state } from './store';

// Markdown + highlighting + KaTeX CSS are the heaviest part of the UI; keep
// them out of the panel's first paint.
const Markdown = lazy(() =>
  import('@/ui/Markdown').then((module) => ({ default: module.Markdown })),
);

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

function ToolCard(props: { part: ToolPart }) {
  const [open, setOpen] = createSignal(false);
  const running = () => props.part.status === 'running';
  const failed = () => props.part.status === 'error';

  return (
    <div class="rounded-lg border border-[var(--border)] bg-[var(--panel)]">
      <button
        type="button"
        class="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[12px]"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open()}
      >
        <span class="text-[var(--muted)]">
          <Show
            when={running()}
            fallback={
              <Show when={failed()} fallback={<Check size={13} class="text-[var(--accent)]" />}>
                <AlertCircle size={13} class="text-[var(--danger)]" />
              </Show>
            }
          >
            <span class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
          </Show>
        </span>
        <Wrench size={12} class="shrink-0 text-[var(--muted)]" />
        <span class="shrink-0 font-medium">{toolLabel(props.part.name)}</span>
        <span class="truncate text-[var(--muted)]">{toolSummary(props.part.args)}</span>
        <span class="ml-auto shrink-0 text-[11px] text-[var(--muted)]">
          <Show when={running()} fallback={
            <Show when={failed()} fallback={
              props.part.durationMs ? `${(props.part.durationMs / 1000).toFixed(1)}s` : ''
            }>
              {t('chat.toolFailed')}
            </Show>
          }>
            {t('chat.toolRunning')}
          </Show>
        </span>
        <ChevronRight
          size={12}
          class={`shrink-0 text-[var(--muted)] transition-transform ${open() ? 'rotate-90' : ''}`}
        />
      </button>
      <Show when={open()}>
        <div class="border-t border-[var(--border)] px-2 py-1.5 text-[11.5px] text-[var(--muted)]">
          <div class="mb-1">
            <span class="font-medium">{t('chat.toolArgs')}</span>
            <pre class="selectable mt-0.5 max-h-40 overflow-auto whitespace-pre-wrap break-words">
              {JSON.stringify(props.part.args, null, 2)}
            </pre>
          </div>
          <Show when={props.part.result}>
            <div>
              <span class="font-medium">{t('chat.toolResult')}</span>
              <pre class="selectable mt-0.5 max-h-60 overflow-auto whitespace-pre-wrap break-words">
                {props.part.result}
              </pre>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function PageChip(props: { part: PagePart }) {
  return (
    <div class="mb-1 flex items-center gap-1 text-[11px] text-[var(--muted)]">
      <span class="chip">
        <FileText size={12} />
        <span title={props.part.url}>{props.part.title}</span>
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
      <div class="mb-1 flex items-center gap-0.5 text-[11px] text-[var(--muted)]">
        <button
          type="button"
          class="btn btn-ghost btn-icon p-0.5"
          disabled={index() <= 0}
          onClick={() => actions.switchSibling(props.message.id, siblings()[index() - 1]!.id)}
        >
          <ChevronLeft size={13} />
        </button>
        <span>{t('chat.siblings', { index: index() + 1, total: siblings().length })}</span>
        <button
          type="button"
          class="btn btn-ghost btn-icon p-0.5"
          disabled={index() >= siblings().length - 1}
          onClick={() => actions.switchSibling(props.message.id, siblings()[index() + 1]!.id)}
        >
          <ChevronRight size={13} />
        </button>
      </div>
    </Show>
  );
}

function MessageItem(props: { message: ChatMessage; streaming: boolean }) {
  const [editing, setEditing] = createSignal(false);
  const [draft, setDraft] = createSignal('');
  const [showThinking, setShowThinking] = createSignal(false);
  const [copied, setCopied] = createSignal(false);

  const isUser = () => props.message.role === 'user';
  const text = () => textOf(props.message);
  const thinking = () =>
    props.message.parts
      .filter((part) => part.type === 'thinking')
      .map((part) => (part.type === 'thinking' ? part.text : ''))
      .join('');
  // Reasoning is "active" only while it is the last thing being produced.
  const thinkingActive = () => props.streaming && Boolean(thinking()) && !text();
  const tools = () =>
    props.message.parts.filter((part): part is ToolPart => part.type === 'tool');
  const thinkingEnabled = () => effectiveThinking() !== 'off';
  // With reasoning on, show the thinking shell from the first frame so the wait
  // happens inside it instead of flashing a separate placeholder.
  const showThinkingShell = () => Boolean(thinking()) || (props.streaming && !text() && thinkingEnabled());

  const startEdit = () => {
    setDraft(text());
    setEditing(true);
  };

  const copy = async () => {
    await navigator.clipboard.writeText(text());
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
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
              fallback={<div class="selectable whitespace-pre-wrap break-words">{text()}</div>}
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
          <Show when={showThinkingShell()}>
            <div
              class="mb-1 cursor-pointer select-none rounded-lg border border-[var(--border)] bg-[var(--panel)]"
              role="button"
              tabindex={0}
              aria-expanded={showThinking()}
              onClick={() => setShowThinking((value) => !value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                setShowThinking((value) => !value);
              }}
            >
              <div class="flex items-center gap-1 px-2 py-1 text-[12px] text-[var(--muted)]">
                <Show
                  when={thinkingActive() || !thinking()}
                  fallback={
                    <ChevronRight
                      size={12}
                      class={`transition-transform ${showThinking() ? 'rotate-90' : ''}`}
                    />
                  }
                >
                  <span class="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />
                </Show>
                thinking
              </div>
              <Show when={showThinking() && thinking()}>
                <div class="whitespace-pre-wrap px-2 pb-2 text-[12px] text-[var(--muted)]">
                  {thinking()}
                </div>
              </Show>
            </div>
          </Show>
          <Show when={tools().length > 0}>
            <div class="mb-1 flex flex-col gap-1">
              <For each={tools()}>{(part) => <ToolCard part={part} />}</For>
            </div>
          </Show>
          <Show when={text()}>
            <Suspense
              fallback={<div class="whitespace-pre-wrap break-words text-[13.5px]">{text()}</div>}
            >
              <Markdown content={text()} final={!props.streaming} />
            </Suspense>
          </Show>
          <Show when={props.streaming && !text() && !showThinkingShell() && tools().length === 0}>
            <div class="flex items-center py-1.5 text-[var(--muted)]">
              <span class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
            </div>
          </Show>
        </Show>
      </div>

      <Show when={props.message.status === 'error' && props.message.error}>
        <div class="mt-1 w-full rounded-lg border border-[var(--danger)] px-2 py-1 text-[12px] text-[var(--danger)] selectable">
          {props.message.error?.message}
        </div>
      </Show>
      <Show when={props.message.status === 'interrupted'}>
        <div class="mt-1 w-full text-[12px] text-[var(--muted)]">{t('chat.interrupted')}</div>
      </Show>

      <div class="mt-1 flex flex-wrap items-center gap-0.5 text-[11px] text-[var(--muted)]">
        <Show when={!props.streaming}>
          <button
            type="button"
            class="btn btn-ghost btn-icon p-1"
            title={t('common.copy')}
            onClick={copy}
          >
            <Show when={copied()} fallback={<Copy size={13} />}>
              <Check size={13} />
            </Show>
          </button>
          <Show when={isUser() && !editing()}>
            <button
              type="button"
              class="btn btn-ghost btn-icon p-1"
              title={t('chat.editMessage')}
              onClick={startEdit}
            >
              <Pencil size={13} />
            </button>
          </Show>
          <Show when={!isUser()}>
            <button
              type="button"
              class="btn btn-ghost btn-icon p-1"
              title={t('chat.regenerate')}
              onClick={() => actions.regenerate(props.message.id)}
            >
              <RefreshCw size={13} />
            </button>
          </Show>
          <button
            type="button"
            class="btn btn-ghost btn-icon p-1"
            title={t('chat.branch')}
            onClick={() => void actions.branchFrom(props.message.id)}
          >
            <GitBranch size={13} />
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
  let content: HTMLDivElement | undefined;
  let pinned = true;

  const scrollToBottom = () => {
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  };

  // Markdown renders asynchronously (and the final reload swaps DOM nodes), so a
  // single scroll can land mid-message. Re-assert for about a second.
  let settleTimers: ReturnType<typeof setTimeout>[] = [];
  let settleUntil = 0;
  const settleScroll = () => {
    pinned = true;
    settleUntil = Date.now() + 1600;
    settleTimers.forEach(clearTimeout);
    settleTimers = [0, 60, 160, 320, 640, 1000, 1500].map((delay) =>
      setTimeout(() => {
        pinned = true;
        scrollToBottom();
      }, delay),
    );
  };

  // Any direct interaction (footnote click, text selection, wheel) ends the
  // forced settle so the user's own scrolling wins immediately.
  const cancelSettle = () => {
    settleTimers.forEach(clearTimeout);
    settleTimers = [];
    settleUntil = 0;
    if (scroller) {
      pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    }
  };

  onMount(() => {
    const observer = new ResizeObserver(() => {
      if (pinned) scrollToBottom();
    });
    if (content) observer.observe(content);
    settleScroll();
    onCleanup(() => {
      observer.disconnect();
      settleTimers.forEach(clearTimeout);
    });
  });

  // New messages and the end of a run both need a settle; streamed tokens do not,
  // so a user who scrolled up mid-stream is not yanked back down.
  createEffect(
    on(
      () => pathMessages().length,
      () => settleScroll(),
      { defer: true },
    ),
  );
  createEffect(
    on(
      () => state.streaming?.messageId ?? '',
      (current) => {
        if (!current) settleScroll();
      },
      { defer: true },
    ),
  );
  createEffect(
    on(
      () => state.pending,
      (pending) => {
        if (pending) pinned = true;
      },
      { defer: true },
    ),
  );

  return (
    <div
      ref={scroller}
      class="flex-1 overflow-y-auto px-3 py-4"
      onPointerDown={cancelSettle}
      onWheel={cancelSettle}
      onTouchStart={cancelSettle}
      onScroll={() => {
        if (!scroller) return;
        // Ignore the scroll events caused by the final DOM swap itself.
        if (Date.now() < settleUntil) return;
        pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
      }}
    >
      <Show when={pathMessages().length === 0}>
        <div class="flex min-h-full flex-col items-center justify-center gap-2 px-4 text-center">
          <div class="text-[20px] font-semibold tracking-tight">{t('chat.emptyTitle')}</div>
          <div class="max-w-[280px] text-[12.5px] leading-relaxed text-[var(--muted)]">
            {t('chat.emptyHint')}
          </div>
        </div>
      </Show>

      <div ref={content} class="flex flex-col gap-4">
        <For each={pathMessages()}>
          {(message) => (
            <MessageItem message={message} streaming={state.streaming?.messageId === message.id} />
          )}
        </For>
      </div>
    </div>
  );
}
