import type { Conversation } from '@/core/types';
import * as repo from '@/core/storage/repos';
import { state, setState } from './state';

/** Keeps the store in step with IndexedDB. Every write goes through here. */

export function patchLocalConversation(id: string, patch: Partial<Conversation>): void {
  const index = state.conversations.findIndex((conversation) => conversation.id === id);
  if (index < 0) return;
  setState('conversations', index, patch);
}

export async function refreshConversations(): Promise<void> {
  setState('conversations', await repo.listConversations());
}

/**
 * Replace the in-memory messages with the stored rows. The engine owns the
 * authoritative parts, so this runs after every run and re-adopts a message
 * that is still streaming (e.g. the panel was reopened mid-run).
 */
export async function reloadMessages(conversationId: string): Promise<void> {
  if (state.activeId !== conversationId) return;
  const messages = await repo.listMessages(conversationId);
  setState('allMessages', messages);
  const streamingMessage = messages.find((message) => message.status === 'streaming');
  if (streamingMessage) {
    setState('streaming', {
      runId: streamingMessage.runId ?? '',
      messageId: streamingMessage.id,
    });
  }
}
