import type { ChatMessage, Conversation, ProviderConfig, ThinkingOpt } from '@/core/types';
import type { ModelInfo } from '@/core/llm/protocol';
import { state } from './state';

export function activeConversation(): Conversation | undefined {
  return state.conversations.find((conversation) => conversation.id === state.activeId);
}

/** The visible branch: the chain from `activeLeafId` back to the root. */
export function pathMessages(): ChatMessage[] {
  const leaf = activeConversation()?.activeLeafId;
  if (!leaf) return [];
  const byId = new Map(state.allMessages.map((message) => [message.id, message]));
  const branch: ChatMessage[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(leaf);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    branch.push(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return branch.reverse();
}

export function siblingsOf(message: ChatMessage): ChatMessage[] {
  return state.allMessages
    .filter((candidate) => candidate.parentId === message.parentId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function activeConfig(): ProviderConfig | undefined {
  return state.providers.find((provider) => provider.id === state.activeConfigId);
}

export function effectiveThinking(): ThinkingOpt {
  return activeConversation()?.params.thinking ?? state.settings.thinkingDefault;
}

export function enabledProviders(): ProviderConfig[] {
  return state.providers.filter((provider) => provider.enabled);
}

export function modelsFor(configId: string): ModelInfo[] {
  return state.models[configId] ?? [];
}

/** The run the visible conversation is showing; undefined when it is idle. */
export function activeRun(): { runId: string; messageId: string } | undefined {
  return state.activeId ? state.runs[state.activeId] : undefined;
}
