import { storage } from 'wxt/utils/storage';
import { plain } from '../plain';
import { normalizeSelectionActions } from '../selection';
import type { Settings } from '../types';
import { DEFAULT_SETTINGS } from '../types';

export const settingsItem = storage.defineItem<Settings>('local:settings.v1', {
  fallback: DEFAULT_SETTINGS,
});

export async function loadSettings(): Promise<Settings> {
  const stored = await settingsItem.getValue();
  // Merge defensively so older/partial values never break the UI.
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    pageContext: { ...DEFAULT_SETTINGS.pageContext, ...(stored?.pageContext ?? {}) },
    selectionActions: stored?.selectionActions?.length
      ? normalizeSelectionActions(stored.selectionActions)
      : DEFAULT_SETTINGS.selectionActions,
  };
}

export async function saveSettings(next: Settings): Promise<void> {
  await settingsItem.setValue(plain(next));
}
