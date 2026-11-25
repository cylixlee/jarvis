import { For, Show, Suspense, createEffect, createSignal, lazy, onCleanup } from 'solid-js';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  GitBranch,
  Pencil,
  RefreshCw,
  Sparkles,
} from 'lucide-solid';
import type { ChatMessage, ToolPart } from '@/core/types';
import { toolLabel, toolSummary } from '@/core/agent/meta';
import { formatNumber, t } from '@/i18n';
import { actions, siblingsOf, state } from './store';
import { ImageThumb, PageChip } from './MessageParts';
import { ToolRow } from './ToolRow';
import { TraceRow } from './TraceRow';
import { formatDuration, textOf } from './messageText';

// Markdown + highlighting + KaTeX CSS are the heaviest part of the UI; keep
// them out of the panel's first paint.
const Markdown = lazy(() =>
  import('@/ui/Markdown').then((module) => ({ default: module.Markdown })),
);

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

export function MessageItem(props: { message: ChatMessage; streaming: boolean }) {
  const [editing, setEditing] = createSignal(false);
  const [draft, setDraft] = createSignal('');
  const [showTrace, setShowTrace] = createSignal(false);
  const [copied, setCopied] = createSignal(false);

  const isUser = () => props.message.role === 'user';
  const text = () => textOf(props.message);
  const thinking = () =>
    props.message.parts
      .filter((part) => part.type === 'thinking')
      .map((part) => (part.type === 'thinking' ? part.text : ''))
      .join('');
  // Reasoning is "active" only while it is the last thing being produced.
  const tools = () =>
    props.message.parts.filter((part): part is ToolPart => part.type === 'tool');
  const traceFailed = () => tools().some((part) => part.status === 'error');
  const traceDuration = () => {
    if (props.message.durationMs) return props.message.durationMs;
    const sum = tools().reduce((total, part) => total + (part.durationMs ?? 0), 0);
    return sum > 0 ? sum : undefined;
  };
  const traceLabel = () => {
    const duration = traceDuration();
    return duration === undefined
      ? t('chat.worked')
      : t('chat.workedFor', { duration: formatDuration(duration) });
  };
  const runningTool = () =>
    [...tools()].reverse().find((part) => part.status === 'running');
  const lastPartType = () => props.message.parts[props.message.parts.length - 1]?.type;
  const activity = (): { label: string; detail: string } => {
    if (!props.streaming) return { label: traceLabel(), detail: '' };
    // Once the answer starts streaming, never flash a stale tool summary.
    if (text()) return { label: t('chat.answering'), detail: '' };
    const running = runningTool();
    if (running) return { label: toolLabel(running.name), detail: toolSummary(running.args) };
    if (lastPartType() === 'thinking') return { label: t('thinking.label'), detail: '' };
    return { label: t('chat.working'), detail: '' };
  };
  const finishedTrace = () => Boolean(thinking()) || tools().length > 0;

  // Rapid tool calls would otherwise flicker the summary. Show a label only
  // after it has been stable for a beat; final/answering states switch at once.
  const [activityShown, setActivityShown] = createSignal(activity());
  let activityTimer: ReturnType<typeof setTimeout> | undefined;
  createEffect(() => {
    const next = activity();
    const current = activityShown();
    if (next.label === current.label && next.detail === current.detail) return;
    const immediate = !props.streaming || next.label === t('chat.answering');
    clearTimeout(activityTimer);
    if (immediate) {
      setActivityShown(next);
      return;
    }
    activityTimer = setTimeout(() => setActivityShown(next), 500);
  });
  onCleanup(() => clearTimeout(activityTimer));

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
          <Show when={props.streaming || finishedTrace()}>
            <div class="mb-0.5">
              <TraceRow
                open={showTrace()}
                state={props.streaming ? 'running' : traceFailed() ? 'error' : 'done'}
                label={activityShown().label}
                detail={activityShown().detail}
                icon={<Sparkles size={12} class="text-[var(--accent)]" />}
                onToggle={() => setShowTrace((value) => !value)}
              >
                <div class="flex flex-col gap-0.5">
                  <Show when={thinking()}>
                    <div class="selectable whitespace-pre-wrap leading-relaxed">{thinking()}</div>
                  </Show>
                  <For each={tools()}>{(part) => <ToolRow part={part} />}</For>
                </div>
              </TraceRow>
            </div>
          </Show>
          <Show when={text()}>
            <Suspense
              fallback={<div class="whitespace-pre-wrap break-words text-[13.5px]">{text()}</div>}
            >
              <Markdown content={text()} final={!props.streaming} />
            </Suspense>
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
