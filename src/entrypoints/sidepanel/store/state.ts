import { createStore } from 'solid-js/store';
import type {
  ChatMessage,
  Conversation,
  PageContext,
  ProviderConfig,
  Settings,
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
  streaming: { runId: string; messageId: string } | null;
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
  streaming: null,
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
function awaitPlaceholderSettings(): Settings {
  return {
    schemaVersion: 1,
    locale: 'auto',
    theme: 'auto',
    defaultSystemPrompt: '',
    sendKey: 'enter',
    pageContext: { enabled: true, autoAttach: true, maxChars: 30000, blocklist: [] },
    selectionActions: [],
    thinkingDefault: 'off',
    showUsage: true,
    onboardingDone: false,
    browserControl: false,
  };
}

export function applyTheme(theme: Settings['theme']): void {
  const root = document.documentElement;
  if (theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = theme;
}
