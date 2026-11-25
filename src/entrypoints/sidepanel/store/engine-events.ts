import type {
  Envelope,
  RunDeltaPayload,
  RunStartedPayload,
  RunToolPayload,
} from '@/core/llm/protocol';
import type { Part } from '@/core/types';
import { t } from '@/i18n';
import { state, setState } from './state';
import { reloadMessages, refreshConversations } from './sync';

/**
 * Everything the engine sends over `jarvis:engine` lands here. These updates are
 * applied in memory only; the engine persists its own copy and `run.done`
 * reloads the authoritative rows.
 */

function appendDelta(payload: RunDeltaPayload): void {
  const index = state.allMessages.findIndex((message) => message.id === state.streaming?.messageId);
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
  const index = state.allMessages.findIndex((message) => message.id === state.streaming?.messageId);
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
      setState({ streaming: { runId: payload.runId, messageId: payload.messageId }, pending: false });
      void refreshConversations().then(() => reloadMessages(payload.conversationId));
      break;
    }
    case 'run.delta':
      appendDelta(envelope.payload as RunDeltaPayload);
      break;
    case 'run.tool':
      applyToolEvent(envelope.payload as RunToolPayload);
      break;
    case 'run.done':
      setState({ streaming: null, pending: false });
      if (state.activeId) void reloadMessages(state.activeId);
      void refreshConversations();
      break;
    case 'run.error':
      setState({
        streaming: null,
        pending: false,
        error: (envelope.payload as { message?: string }).message ?? t('chat.error'),
      });
      break;
    case 'conversation.updated':
      void refreshConversations();
      if (state.activeId) void reloadMessages(state.activeId);
      break;
    default:
      break;
  }
}
