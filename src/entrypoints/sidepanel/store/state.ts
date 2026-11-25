import { createStore } from 'solid-js/store';
import {
  DEFAULT_SETTINGS,
  type ChatMessage,
  type Conversation,
  type PageContext,
  type ProviderConfig,
  type Settings,
} from '@/core/types';
import type { ModelInfo } from '@/core/llm/protocol';

export interface PendingImage {
  id: string;
  mime: string;
  name?: string;
  blob: Blob;
}

export type SettingsTab = 'general' | 'providers' | 'about';

export interface State {
  ready: boolean;
  view: 'chat' | 'settings';
  settingsTab: SettingsTab;
  drawer: boolean;
  editingProviderId: string | null;
  settings: Settings;
  providers: ProviderConfig[];
  models: Record<string, ModelInfo[]>;
  conversations: Conversation[];
  allMessages: ChatMessage[];
  activeId: string | null;
  activeConfigId: string;
  activeModelId: string;
  /**
   * In-flight runs by conversation. This is the only record of "a run is
   * happening": the run shown by the panel is derived (`activeRun()`), so
   * switching conversations cannot leave the two out of sync.
   */
  runs: Record<string, { runId: string; messageId: string }>;
  pending: boolean;
  error: string;
  toast: string;
  draft: string;
  page: PageContext | null;
  pageInfo: { url: string; title: string } | null;
  pageSupported: boolean;
  pageSuspended: boolean;
  selection: string;
  images: PendingImage[];
  leavePrompt: boolean;
}

export const [state, setState] = createStore<State>({
  ready: false,
  view: 'chat',
  settingsTab: 'general',
  drawer: false,
  editingProviderId: null,
  settings: awaitPlaceholderSettings(),
  providers: [],
  models: {},
  conversations: [],
  allMessages: [],
  activeId: null,
  activeConfigId: '',
  activeModelId: '',
  runs: {},
  pending: false,
  error: '',
  toast: '',
  draft: '',
  page: null,
  pageInfo: null,
  pageSupported: false,
  pageSuspended: false,
  selection: '',
  images: [],
  leavePrompt: false,
});

// Settings are async-loaded; a synchronous placeholder keeps the store typed.
// Derived from DEFAULT_SETTINGS so a new field only has to be declared once, and
// copied deeply enough that store writes cannot leak back into the constant.
function awaitPlaceholderSettings(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    defaultSystemPrompt: '',
    selectionActions: [],
    pageContext: { ...DEFAULT_SETTINGS.pageContext, blocklist: [] },
  };
}

export function applyTheme(theme: Settings['theme']): void {
  const root = document.documentElement;
  if (theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = theme;
}
