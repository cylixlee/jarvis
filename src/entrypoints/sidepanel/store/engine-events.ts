import type {
  Envelope,
  RunDeltaPayload,
  RunStartedPayload,
  RunToolPayload,
} from '@/core/llm/protocol';
import type { Part } from '@/core/types';
import { t } from '@/i18n';
import { state, setState } from './state';
import { forgetRun, refreshConversations, registerRun, reloadMessages } from './sync';

/**
 * Everything the engine sends over `jarvis:engine` lands here. These updates are
 * applied in memory only; the engine persists its own copy and `run.done`
 * reloads the authoritative rows.
 *
 * Every event carries a `runId` and is routed by it. Do not resolve the target
 * from "whatever is streaming on screen": two runs can be in flight at once, and
 * the background one would paint its tokens into the foreground message.
 */

function conversationOfRun(runId: string): string | undefined {
  for (const [conversationId, run] of Object.entries(state.runs)) {
    if (run.runId === runId) return conversationId;
  }
  return undefined;
}

/** Index of the message this run writes into, or -1 when it is not on screen. */
function liveIndex(runId: string): number {
  const conversationId = conversationOfRun(runId);
  if (!conversationId || conversationId !== state.activeId) return -1;
  const messageId = state.runs[conversationId]?.messageId;
  if (!messageId) return -1;
  return state.allMessages.findIndex((message) => message.id === messageId);
}

function appendDelta(payload: RunDeltaPayload): void {
  const index = liveIndex(payload.runId);
  if (index < 0) return;
  const current = state.allMessages[index];
  if (!current) return;
  const parts: Part[] = [...current.parts];
  const last = parts[parts.length - 1];
  if (last && last.type === payload.channel) {
    parts[parts.length - 1] = { type: payload.channel, text: last.text + payload.delta };
  } else {
    parts.push({ type: payload.channel, text: payload.delta });
  }
  setState('allMessages', index, 'parts', parts);
}

function applyToolEvent(payload: RunToolPayload): void {
  const index = liveIndex(payload.runId);
  if (index < 0) return;
  const current = state.allMessages[index];
  if (!current) return;
  const parts: Part[] = [...current.parts];
  const partIndex = parts.findIndex(
    (part) => part.type === 'tool' && part.callId === payload.callId,
  );

  if (partIndex < 0) {
    if (payload.status !== 'running') return;
    parts.push({
      type: 'tool',
      callId: payload.callId,
      name: payload.name,
      args: payload.args,
      status: 'running',
    });
  } else {
    const existing = parts[partIndex];
    if (!existing || existing.type !== 'tool') return;
    parts[partIndex] = {
      ...existing,
      status: payload.status,
      result: payload.result ?? existing.result,
      durationMs: payload.durationMs ?? existing.durationMs,
      attachmentId: payload.attachmentId ?? existing.attachmentId,
      mime: payload.mime ?? existing.mime,
    };
  }
  setState('allMessages', index, 'parts', parts);
}

export function handleEngineEvent(envelope: Envelope): void {
  switch (envelope.type) {
    case 'run.started': {
      const payload = envelope.payload as RunStartedPayload;
      registerRun(payload.conversationId, { runId: payload.runId, messageId: payload.messageId });
      setState('pending', false);
      void refreshConversations().then(() => reloadMessages(payload.conversationId));
      break;
    }
    case 'run.delta':
      appendDelta(envelope.payload as RunDeltaPayload);
      break;
    case 'run.tool':
      applyToolEvent(envelope.payload as RunToolPayload);
      break;
    case 'run.done': {
      const { runId } = envelope.payload as { runId: string };
      const conversationId = conversationOfRun(runId);
      forgetRun(runId);
      setState('pending', false);
      if (conversationId === state.activeId) void reloadMessages(conversationId);
      void refreshConversations();
      break;
    }
    case 'run.error': {
      const payload = envelope.payload as { runId?: string; message?: string };
      const conversationId = payload.runId ? conversationOfRun(payload.runId) : undefined;
      if (payload.runId) forgetRun(payload.runId);
      setState('pending', false);
      // A failure in a background conversation must not pop up over the one on
      // screen; its message row carries the error instead.
      if (!payload.runId || conversationId === state.activeId) {
        setState('error', payload.message ?? t('chat.error'));
      }
      break;
    }
    case 'conversation.updated':
      void refreshConversations();
      if (state.activeId) void reloadMessages(state.activeId);
      break;
    default:
      break;
  }
}
