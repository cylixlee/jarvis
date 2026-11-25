import { For, Show, createEffect, on, onCleanup, onMount } from 'solid-js';
import { t } from '@/i18n';
import { activeRun, pathMessages, state } from './store';
import { MessageItem } from './MessageItem';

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
      () => activeRun()?.messageId ?? '',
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
            <MessageItem message={message} streaming={activeRun()?.messageId === message.id} />
          )}
        </For>
      </div>
    </div>
  );
}
