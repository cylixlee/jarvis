import { storage } from 'wxt/utils/storage';

/**
 * Where the user was, so reopening the panel lands in the same place.
 *
 * `activeConversationId: null` is meaningful: the user pressed "+" and was
 * composing a new chat. It must not be confused with "nothing stored yet",
 * which falls back to the most recent conversation.
 */
export interface UiState {
  activeConversationId: string | null;
}

const uiItem = storage.defineItem<UiState>('local:ui.v1');

export async function loadUiState(): Promise<UiState | null> {
  const stored: unknown = await uiItem.getValue().catch(() => null);
  if (typeof stored !== 'object' || stored === null) return null;
  const id = (stored as { activeConversationId?: unknown }).activeConversationId;
  if (id === null) return { activeConversationId: null };
  if (typeof id === 'string') return { activeConversationId: id };
  return null;
}

/** Fire-and-forget: remembering the location must never fail a user action. */
export function rememberConversation(activeConversationId: string | null): void {
  void uiItem.setValue({ activeConversationId }).catch(() => undefined);
}
