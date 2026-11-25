import { browser } from 'wxt/browser';
import type {
  ChatMessage,
  Conversation,
  Part,
  ProviderConfig,
  Settings,
  ThinkingOpt,
} from '@/core/types';
import * as repo from '@/core/storage/repos';
import { uid } from '@/core/storage/db';
import { loadSettings, saveSettings } from '@/core/storage/settings';
import { loadProviders, saveProviders } from '@/core/storage/providers';
import { loadUiState, rememberConversation } from '@/core/storage/ui';
import { applyLocale, t } from '@/i18n';
import { engineClient } from '../engineClient';
import { handleEngineEvent } from './engine-events';
import { pickDefaultModel, refreshModels } from './models';
import { commitPageChange, connectPageBridge } from './page';
import { activeConfig, activeConversation, activeRun } from './selectors';
import { startupConversation } from './startup';
import {
  applyTheme,
  setState,
  state,
  type PendingImage,
  type SettingsTab,
  type State,
} from './state';
import {
  forgetRun,
  patchLocalConversation,
  refreshConversations,
  registerRun,
  reloadMessages,
} from './sync';

/** Registered by the provider editor: returns true when leaving is safe. */
let leaveGuard: (() => boolean) | null = null;
let pendingLeave: (() => void) | null = null;
let initialised = false;

export function setLeaveGuard(guard: (() => boolean) | null): void {
  leaveGuard = guard;
}

/** Conversations with a run in flight, whether or not they are on screen. */
function runningConversationIds(): Set<string> {
  return new Set(Object.keys(state.runs));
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

      // Open where the user left off before flipping `ready`, so the panel
      // never flashes an empty state on top of an existing chat. A remembered
      // `null` means they pressed "+": keep the new chat empty.
      const ui = await loadUiState();
      const target = startupConversation(state.conversations, ui);
      if (target) await actions.openConversation(target.id);

      setState('ready', true);

      browser.tabs.onActivated.addListener(() => {
        if (state.settings.pageContext.enabled) void connectPageBridge();
      });
      browser.tabs.onUpdated.addListener((tabId, info) => {
        if (info.status !== 'complete' || !state.settings.pageContext.enabled) return;
        // Background tabs load all the time; only the visible one is ours.
        void browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
          if (tab?.id === tabId) void connectPageBridge();
        });
      });

      // Booting the offscreen engine must not delay the first paint.
      void (async () => {
        await engineClient.ensure().catch(() => undefined);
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
    setState({
      activeId: id,
      allMessages: [],
      pageSuspended: false,
      selection: '',
      pending: false,
    });
    const conversation = state.conversations.find((candidate) => candidate.id === id);
    if (!conversation) return;
    rememberConversation(id);
    setState({
      activeConfigId: conversation.providerConfigId,
      activeModelId: conversation.modelId,
    });
    await reloadMessages(id);
    if (state.settings.pageContext.autoAttach) void connectPageBridge();
  },

  newConversation(): void {
    rememberConversation(null);
    setState({
      activeId: null,
      allMessages: [],
      pending: false,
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
    if (!text || activeRun()) return;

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
      rememberConversation(conversation.id);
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
    setState('pending', true);
    // Register before the round trip: the user can switch conversations while
    // `run.start` is still in flight, and `run.started` would then be missed.
    registerRun(conversation.id, { runId, messageId: '' });

    // Make sure the engine document exists before the command is posted; a
    // BroadcastChannel message with no listener is silently dropped.
    try {
      await engineClient.ensure();
    } catch (error) {
      // The run never reached the engine, so nothing will ever finish it.
      console.warn('Jarvis engine unavailable', error);
      forgetRun(runId);
      setState('pending', false);
      if (state.activeId === conversation.id) setState('error', t('chat.engineUnavailable'));
      return;
    }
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
      const run = state.runs[conversation.id];
      if (run?.runId !== runId || run.messageId) return;
      forgetRun(runId);
      setState('pending', false);
      if (state.activeId === conversation.id) setState('error', t('chat.error'));
    }, 12_000);
  },

  abort(): void {
    const run = activeRun();
    if (!run) return;
    engineClient.send('run.abort', { runId: run.runId });
  },

  regenerate(messageId: string): void {
    if (activeRun()) return;
    const message = state.allMessages.find((candidate) => candidate.id === messageId);
    const conversation = activeConversation();
    const config = activeConfig();
    if (!message || !conversation || !config || !message.parentId) return;
    void actions.run(conversation, message.parentId, config, state.activeModelId);
  },

  async editUserMessage(messageId: string, text: string): Promise<void> {
    if (activeRun()) return;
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
    // Deleting a conversation a run is writing into would leave the engine
    // appending to a row nobody can reach, so those are always kept — including
    // the ones running in the background.
    const keep = runningConversationIds();
    for (const conversation of [...state.conversations]) {
      if (keep.has(conversation.id)) continue;
      await repo.deleteConversation(conversation.id);
    }
    await refreshConversations();
    if (keep.size === 0) {
      setState({ activeId: null, allMessages: [] });
      rememberConversation(null);
      actions.setToast(t('about.cleared'));
      return;
    }
    actions.setToast(t('about.clearedExceptActive'));
  },
};
