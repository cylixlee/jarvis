import { produce } from 'solid-js/store';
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

export function registerRun(
  conversationId: string,
  run: { runId: string; messageId: string },
): void {
  setState('runs', conversationId, run);
}

// `setState('runs', nextObject)` merges into the existing record instead of
// replacing it, so a delete only takes effect through `produce`.
export function forgetRun(runId: string): void {
  setState(
    'runs',
    produce((runs) => {
      for (const [conversationId, run] of Object.entries(runs)) {
        if (run.runId === runId) delete runs[conversationId];
      }
    }),
  );
}

export function forgetConversationRun(conversationId: string): void {
  setState(
    'runs',
    produce((runs) => {
      delete runs[conversationId];
    }),
  );
}

/**
 * Replace the in-memory messages with the stored rows. The engine owns the
 * authoritative parts, so this runs after every run and re-adopts a message
 * that is still streaming (e.g. the panel was reopened mid-run).
 */
export async function reloadMessages(conversationId: string): Promise<void> {
  if (state.activeId !== conversationId) return;
  const messages = await repo.listMessages(conversationId);
  // A slow read can land after the user switched away; writing it now would
  // put one conversation's messages under another.  
  if (state.activeId !== conversationId) return;
  setState('allMessages', messages);

  const streamingMessage = messages.find((message) => message.status === 'streaming');
  if (streamingMessage) {
    registerRun(conversationId, {
      runId: streamingMessage.runId ?? '',
      messageId: streamingMessage.id,
    });
    return;
  }
  // Storage is the authority on whether anything is still running here. Dropping
  // the entry when no streaming row exists is what lets a missed `run.done`
  // repair itself the next time this conversation is read.
  const run = state.runs[conversationId];
  if (run?.messageId) forgetConversationRun(conversationId);
}
