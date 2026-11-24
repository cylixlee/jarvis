import { browser } from 'wxt/browser';
import { createStore } from 'solid-js/store';
import type {
  ChatMessage,
  Conversation,
  Part,
  PageContext,
  ProviderConfig,
  Settings,
  ThinkingOpt,
} from '@/core/types';
import * as repo from '@/core/storage/repos';
import { uid } from '@/core/storage/db';
import { loadSettings, saveSettings } from '@/core/storage/settings';
import { loadProviders, saveProviders } from '@/core/storage/providers';
import type { Envelope, ModelInfo, RunDeltaPayload, RunStartedPayload, RunToolPayload } from '@/core/llm/protocol';
import { applyLocale, t } from '@/i18n';
import { engineClient } from './engineClient';
import { connectPage, htmlToMarkdown } from './pageContext';

export interface PendingImage {
  id: string;
  mime: string;
  name?: string;
  blob: Blob;
}

export type SettingsTab = 'general' | 'providers' | 'about';

interface State {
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

/** Registered by the provider editor: returns true when leaving is safe. */
let leaveGuard: (() => boolean) | null = null;
let pendingLeave: (() => void) | null = null;

export function setLeaveGuard(guard: (() => boolean) | null): void {
  leaveGuard = guard;
}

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

export function activeConversation(): Conversation | undefined {
  return state.conversations.find((conversation) => conversation.id === state.activeId);
}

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

function applyTheme(theme: Settings['theme']): void {
  const root = document.documentElement;
  if (theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = theme;
}

function patchLocalConversation(id: string, patch: Partial<Conversation>): void {
  const index = state.conversations.findIndex((conversation) => conversation.id === id);
  if (index < 0) return;
  setState('conversations', index, patch);
}

async function refreshConversations(): Promise<void> {
  setState('conversations', await repo.listConversations());
}

async function reloadMessages(conversationId: string): Promise<void> {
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

function pickDefaultModel(): void {
  const preferred = state.providers.find((provider) => provider.id === state.settings.defaultProviderConfigId);
  const config = preferred?.enabled ? preferred : enabledProviders()[0];
  if (!config) {
    setState({ activeConfigId: '', activeModelId: '' });
    return;
  }
  const models = modelsFor(config.id);
  const preferredModel = models.find((model) => model.id === state.settings.defaultModelId);
  const modelId = preferredModel?.id ?? models[0]?.id ?? config.models[0]?.id ?? '';
  setState({ activeConfigId: config.id, activeModelId: modelId });
}

function refreshModels(): void {
  for (const provider of state.providers) {
    setState(
      'models',
      provider.id,
      provider.models.map((model) => ({
        id: model.id,
        name: model.label ?? model.id,
        contextWindow: model.contextWindow ?? 128_000,
        maxTokens: model.maxTokens ?? 8192,
        vision: Boolean(model.vision),
        thinking: Boolean(model.thinking),
      })),
    );
  }
  if (!state.activeModelId) pickDefaultModel();
}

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

function handleEngineEvent(envelope: Envelope): void {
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

let pageCleanup: (() => void) | null = null;
let initialised = false;

export async function connectPageBridge(forceExtract = false): Promise<void> {
  pageCleanup?.();
  pageCleanup = null;

  if (!state.settings.pageContext.enabled) {
    setState({ page: null, pageInfo: null, pageSupported: false, selection: '' });
    return;
  }

  const shouldExtract =
    forceExtract || (!state.pageSuspended && state.settings.pageContext.autoAttach);

  pageCleanup = await connectPage(
    {
      onReady: (info) => {
        setState({
          pageSupported: info.supported,
          pageInfo: info.supported ? { url: info.url, title: info.title } : null,
        });
        if (!info.supported) setState({ page: null, selection: '' });
      },
      onPage: (payload) => {
        if (!shouldExtract) return;
        void (async () => {
          const converted = await htmlToMarkdown(
            payload.html,
            payload.text,
            state.settings.pageContext.maxChars,
          );
          setState('page', {
            url: payload.url,
            title: payload.title,
            text: converted.text,
            truncated: payload.truncated || converted.truncated,
            chars: payload.chars,
          });
        })();
      },
      onSelection: (text) => {
        // Page attachment and text selection are mutually exclusive: starting a
        // selection drops the page so the selection actions become available.
        if (text.trim() && state.page) {
          setState({ page: null, pageSuspended: true, selection: text });
          return;
        }
        setState('selection', text);
      },
    },
    { extract: shouldExtract },
  );
}

export const actions = {
  async init(): Promise<void> {
    if (initialised) return;
    initialised = true;

    try {
      const [settings, providers] = await Promise.all([loadSettings(), loadProviders()]);
      setState({ settings, providers });
      applyLocale(settings.locale);
      applyTheme(settings.theme);
      refreshModels();

      setState('conversations', await repo.listConversations());
      engineClient.onEvent(handleEngineEvent);

      // Open the most recent conversation before flipping `ready`, so the panel
      // never flashes an empty state on top of an existing chat.
      const first = state.conversations[0];
      if (first) await actions.openConversation(first.id);

      setState('ready', true);

      browser.tabs.onActivated.addListener(() => {
        if (state.settings.pageContext.enabled) void connectPageBridge();
      });
      browser.tabs.onUpdated.addListener((_tabId, info) => {
        if (info.status === 'complete' && state.settings.pageContext.enabled) void connectPageBridge();
      });

      // Booting the offscreen engine must not delay the first paint.
      void (async () => {
        await engineClient.ensure();
        void connectPageBridge();
      })();
    } catch (error) {
      setState('error', error instanceof Error ? error.message : String(error));
    } finally {
      setState('ready', true);
    }
  },

  setView(view: State['view']): void {
    setState('view', view);
  },

  setSettingsTab(tab: SettingsTab): void {
    setState({ settingsTab: tab, view: 'settings' });
  },

  setEditingProvider(id: string | null): void {
    setState('editingProviderId', id);
  },

  /** Run a navigation action, unless the form has unsaved changes. */
  requestLeave(action: () => void): void {
    if (leaveGuard && !leaveGuard()) {
      pendingLeave = action;
      setState('leavePrompt', true);
      return;
    }
    action();
  },

  discardLeave(): void {
    const action = pendingLeave;
    pendingLeave = null;
    leaveGuard = null;
    setState({ leavePrompt: false, editingProviderId: null });
    action?.();
  },

  cancelLeave(): void {
    pendingLeave = null;
    setState('leavePrompt', false);
  },

  toggleDrawer(open?: boolean): void {
    setState('drawer', open ?? !state.drawer);
  },

  setError(message: string): void {
    setState('error', message);
  },

  clearError(): void {
    setState('error', '');
  },

  setToast(message: string): void {
    setState('toast', message);
    setTimeout(() => {
      if (state.toast === message) setState('toast', '');
    }, 2000);
  },

  setDraft(text: string): void {
    setState('draft', text);
  },

  async openConversation(id: string): Promise<void> {
    setState({ activeId: id, allMessages: [], pageSuspended: false, selection: '', streaming: null });
    const conversation = state.conversations.find((candidate) => candidate.id === id);
    if (!conversation) return;
    setState({
      activeConfigId: conversation.providerConfigId,
      activeModelId: conversation.modelId,
    });
    await reloadMessages(id);
    if (state.settings.pageContext.autoAttach) void connectPageBridge();
  },

  newConversation(): void {
    setState({
      activeId: null,
      allMessages: [],
      draft: '',
      images: [],
      pageSuspended: false,
      error: '',
      drawer: false,
      view: 'chat',
    });
    pickDefaultModel();
    if (state.settings.pageContext.autoAttach) void connectPageBridge();
  },

  async deleteConversation(id: string): Promise<void> {
    await repo.deleteConversation(id);
    await refreshConversations();
    if (state.activeId === id) actions.newConversation();
  },

  async renameConversation(id: string, title: string): Promise<void> {
    const clean = title.trim();
    if (!clean) return;
    await repo.patchConversation(id, { title: clean });
    patchLocalConversation(id, { title: clean });
  },

  selectModel(configId: string, modelId: string): void {
    setState({ activeConfigId: configId, activeModelId: modelId });
    const conversation = activeConversation();
    if (conversation) void repo.patchConversation(conversation.id, { providerConfigId: configId, modelId });
    const next: Settings = {
      ...state.settings,
      defaultProviderConfigId: configId,
      defaultModelId: modelId,
    };
    void actions.saveSettings(next);
  },

  setThinking(level: ThinkingOpt): void {
    const conversation = activeConversation();
    if (conversation) {
      const params = { ...conversation.params, thinking: level };
      void repo.patchConversation(conversation.id, { params });
      patchLocalConversation(conversation.id, { params });
    }
    void actions.saveSettings({ ...state.settings, thinkingDefault: level });
  },

  async send(raw: string): Promise<void> {
    const text = raw.trim();
    if (!text || state.streaming || state.pending) return;

    const config = activeConfig();
    if (!config) {
      setState('error', t('chat.noProvider'));
      return;
    }
    if (!state.activeModelId) {
      setState('error', t('chat.selectModel'));
      return;
    }

    let conversation = activeConversation();
    if (!conversation) {
      conversation = await repo.createConversation({
        providerConfigId: config.id,
        modelId: state.activeModelId,
        params: { thinking: state.settings.thinkingDefault },
      });
      setState('conversations', [conversation, ...state.conversations]);
      setState('activeId', conversation.id);
    }

    const parts: Part[] = [];
    if (state.page && !state.pageSuspended && state.settings.pageContext.enabled) {
      parts.push({ type: 'page', ...state.page });
    }
    for (const image of state.images) {
      await repo.putAttachment({
        id: image.id,
        conversationId: conversation.id,
        mime: image.mime,
        name: image.name,
        blob: image.blob,
        createdAt: Date.now(),
      });
      parts.push({ type: 'image', attachmentId: image.id, mime: image.mime, name: image.name });
    }
    parts.push({ type: 'text', text });

    const userMessage: ChatMessage = {
      id: uid(),
      conversationId: conversation.id,
      parentId: conversation.activeLeafId ?? null,
      role: 'user',
      parts,
      status: 'complete',
      modelId: state.activeModelId,
      providerId: config.id,
      createdAt: Date.now(),
    };

    await repo.putMessage(userMessage);
    await repo.patchConversation(conversation.id, {
      activeLeafId: userMessage.id,
      updatedAt: Date.now(),
      providerConfigId: config.id,
      modelId: state.activeModelId,
    });
    patchLocalConversation(conversation.id, {
      activeLeafId: userMessage.id,
      updatedAt: Date.now(),
      providerConfigId: config.id,
      modelId: state.activeModelId,
    });
    setState({
      draft: '',
      images: [],
      error: '',
      allMessages: [...state.allMessages, userMessage],
    });

    void actions.run(conversation, userMessage.id, config, state.activeModelId);
  },

  async run(
    conversation: Conversation,
    parentId: string,
    config: ProviderConfig,
    modelId: string,
  ): Promise<void> {
    const runId = uid();
    setState({ pending: true, streaming: { runId, messageId: '' } });

    // Make sure the engine document exists before the command is posted; a
    // BroadcastChannel message with no listener is silently dropped.
    await engineClient.ensure();
    engineClient.send('run.start', {
      runId,
      conversationId: conversation.id,
      parentId,
      config,
      modelId,
      systemPrompt: conversation.systemPrompt?.trim() || state.settings.defaultSystemPrompt,
      params: { ...conversation.params, thinking: conversation.params.thinking ?? state.settings.thinkingDefault },
      browserControl: state.settings.browserControl,
    });

    setTimeout(() => {
      if (state.streaming?.runId === runId && !state.streaming.messageId) {
        setState({ pending: false, streaming: null, error: t('chat.error') });
      }
    }, 12_000);
  },

  abort(): void {
    if (!state.streaming) return;
    engineClient.send('run.abort', { runId: state.streaming.runId });
  },

  regenerate(messageId: string): void {
    if (state.streaming) return;
    const message = state.allMessages.find((candidate) => candidate.id === messageId);
    const conversation = activeConversation();
    const config = activeConfig();
    if (!message || !conversation || !config || !message.parentId) return;
    void actions.run(conversation, message.parentId, config, state.activeModelId);
  },

  async editUserMessage(messageId: string, text: string): Promise<void> {
    if (state.streaming) return;
    const message = state.allMessages.find((candidate) => candidate.id === messageId);
    const conversation = activeConversation();
    const config = activeConfig();
    if (!message || !conversation || !config) return;
    const clean = text.trim();
    if (!clean) return;

    const parts: Part[] = message.parts.map((part) =>
      part.type === 'text' ? { type: 'text', text: clean } : part,
    );
    const next: ChatMessage = {
      ...message,
      id: uid(),
      parentId: message.parentId,
      parts,
      status: 'complete',
      createdAt: Date.now(),
      usage: undefined,
      error: undefined,
    };
    await repo.putMessage(next);
    await repo.patchConversation(conversation.id, { activeLeafId: next.id, updatedAt: Date.now() });
    patchLocalConversation(conversation.id, { activeLeafId: next.id, updatedAt: Date.now() });
    await reloadMessages(conversation.id);
    void actions.run(conversation, next.id, config, state.activeModelId);
  },

  async branchFrom(messageId: string): Promise<void> {
    const conversation = activeConversation();
    if (!conversation) return;
    const branch = await repo.pathTo(conversation.id, messageId);
    if (branch.length === 0) return;

    const copy = await repo.createConversation({
      providerConfigId: conversation.providerConfigId,
      modelId: conversation.modelId,
      params: conversation.params,
    });

    let parentId: string | null = null;
    for (const message of branch) {
      const id = uid();
      await repo.putMessage({
        ...message,
        id,
        conversationId: copy.id,
        parentId,
        status: message.status === 'streaming' ? 'interrupted' : message.status,
        runId: undefined,
      });
      parentId = id;
    }
    await repo.patchConversation(copy.id, {
      activeLeafId: parentId ?? undefined,
      messageCount: branch.length,
      title: conversation.title,
      preview: conversation.preview,
    });

    await refreshConversations();
    await actions.openConversation(copy.id);
  },

  switchSibling(messageId: string, siblingId: string): void {
    const conversation = activeConversation();
    if (!conversation) return;
    void (async () => {
      const leaf = await repo.deepestLeaf(conversation.id, siblingId);
      await repo.patchConversation(conversation.id, { activeLeafId: leaf, updatedAt: Date.now() });
      patchLocalConversation(conversation.id, { activeLeafId: leaf });
      await reloadMessages(conversation.id);
    })();
  },

  async saveSettings(next: Settings): Promise<void> {
    const previous = state.settings;
    setState('settings', next);
    applyLocale(next.locale);
    applyTheme(next.theme);
    await saveSettings(next);

    if (!next.pageContext.enabled) {
      commitPageChange();
      return;
    }
    if (!previous.pageContext.enabled || (!previous.pageContext.autoAttach && next.pageContext.autoAttach)) {
      void connectPageBridge();
    }
  },

  async saveProviders(next: ProviderConfig[]): Promise<void> {
    setState('providers', next);
    await saveProviders(next);
    refreshModels();
    if (!next.some((provider) => provider.id === state.activeConfigId && provider.enabled)) {
      pickDefaultModel();
    }
  },

  async upsertProvider(provider: ProviderConfig): Promise<void> {
    const index = state.providers.findIndex((candidate) => candidate.id === provider.id);
    const next = [...state.providers];
    if (index >= 0) next[index] = provider;
    else next.push(provider);
    await actions.saveProviders(next);
    setState('editingProviderId', null);
    actions.setToast(t('common.saved'));
  },

  async removeProvider(id: string): Promise<void> {
    await actions.saveProviders(state.providers.filter((provider) => provider.id !== id));
    if (state.editingProviderId === id) setState('editingProviderId', null);
    actions.setToast(t('common.deleted'));
  },

  detachPage(): void {
    setState({ page: null, pageSuspended: true });
  },

  async toggleBrowserControl(): Promise<void> {
    const next = !state.settings.browserControl;
    await actions.saveSettings({ ...state.settings, browserControl: next });
    actions.setToast(next ? t('chat.browserControlOn') : t('chat.browserControlOff'));
  },

  attachPage(): void {
    setState({ pageSuspended: false, selection: '' });
    void connectPageBridge(true);
  },

  async captureScreenshot(): Promise<void> {
    try {
      const response = (await browser.runtime.sendMessage({ type: 'capture.visible' })) as {
        ok: boolean;
        dataUrl?: string;
        error?: string;
      };
      if (!response?.ok || !response.dataUrl) {
        setState('error', response?.error ?? 'Could not capture the page');
        return;
      }
      const blob = await (await fetch(response.dataUrl)).blob();
      actions.addImages([new File([blob], 'screenshot.png', { type: blob.type || 'image/png' })]);
    } catch (error) {
      setState('error', error instanceof Error ? error.message : String(error));
    }
  },

  addImages(files: File[]): void {
    const images: PendingImage[] = files
      .filter((file) => file.type.startsWith('image/'))
      .map((file) => ({ id: uid(), mime: file.type, name: file.name, blob: file }));
    if (images.length === 0) return;
    setState('images', [...state.images, ...images]);
  },

  removeImage(id: string): void {
    setState('images', state.images.filter((image) => image.id !== id));
  },

  async clearAllData(): Promise<void> {
    for (const conversation of [...state.conversations]) {
      await repo.deleteConversation(conversation.id);
    }
    setState({ conversations: [], activeId: null, allMessages: [] });
    actions.setToast(t('about.cleared'));
  },
};

function commitPageChange(): void {
  pageCleanup?.();
  pageCleanup = null;
  setState({ page: null, selection: '', pageSupported: false });
}
