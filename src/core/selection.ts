import type { SelectionAction } from './types';
import { t } from '@/i18n';

const BUILT_IN_IDS = ['explain', 'translate', 'rewrite', 'summarize'] as const;

type BuiltInId = (typeof BUILT_IN_IDS)[number];

function isBuiltInId(value: string): value is BuiltInId {
  return (BUILT_IN_IDS as readonly string[]).includes(value);
}

/** Display label for a selection action: built-ins are localized, custom ones keep their label. */
export function selectionActionLabel(action: SelectionAction): string {
  if (action.id) return t(`selection.${action.id}` as 'selection.explain');
  return action.label || t('selection.custom');
}

/**
 * Older configurations stored the English default labels. Adopt them into the
 * built-in ids once so they follow the UI language instead of freezing English.
 */
export function normalizeSelectionActions(actions: SelectionAction[]): SelectionAction[] {
  return actions.map((action) => {
    if (action.id) return { ...action, label: '' };
    const match = BUILT_IN_IDS.find((id) => action.label.trim().toLowerCase() === id);
    return match ? { ...action, id: match, label: '' } : action;
  });
}

export function isBuiltInSelectionId(value: string): value is BuiltInId {
  return isBuiltInId(value);
}
