import type { UiState } from '@/core/storage/ui';

/**
 * Which conversation to show on boot. Pure so it can be tested without
 * `chrome.storage`: `ui === null` means nothing was stored (first run or an
 * older build), so fall back to the most recent one; a stored `null` is the
 * user's "+" and must leave the panel empty.
 */
export function startupConversation<T extends { id: string }>(
  conversations: T[],
  ui: UiState | null,
): T | undefined {
  const remembered = ui?.activeConversationId
    ? conversations.find((conversation) => conversation.id === ui.activeConversationId)
    : undefined;
  if (remembered) return remembered;
  return ui?.activeConversationId === null ? undefined : conversations[0];
}
