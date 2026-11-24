import { browser } from 'wxt/browser';
import { For, Show, createEffect, createSignal, onCleanup } from 'solid-js';
import { X } from 'lucide-solid';
import { ConfirmButton } from '@/ui/ConfirmButton';
import { createStore } from 'solid-js/store';
import type { ProviderConfig, Settings } from '@/core/types';
import type { ModelInfo } from '@/core/llm/protocol';
import {
  KNOWN_PROVIDERS,
  knownProviderLabel,
  parseProviderType,
  providerTypeValue,
} from '@/core/providers';
import { plain } from '@/core/plain';
import { selectionActionLabel } from '@/core/selection';
import { uid } from '@/core/storage/db';
import { Dropdown, type DropdownOption } from '@/ui/Dropdown';
import { actions, modelsFor, state } from './store';
import { probeModels } from './providerProbe';
import { t } from '@/i18n';

function blankConfig(): ProviderConfig {
  return {
    id: uid(),
    label: '',
    kind: 'builtin',
    providerId: 'deepseek',
    apiKey: '',
    models: [],
    enabled: true,
  };
}

function typeOptions(): DropdownOption[] {
  return [
    ...KNOWN_PROVIDERS.map((provider) => ({ value: provider.id, label: provider.label })),
    { value: 'openai-compatible', label: t('providers.kindOpenAICompatible') },
    { value: 'anthropic-compatible', label: t('providers.kindAnthropicCompatible') },
  ];
}

function ProviderEditor(props: { initial: ProviderConfig }) {
  const [config, setConfig] = createStore<ProviderConfig>(plain(props.initial));
  const [catalog, setCatalog] = createSignal<ModelInfo[]>([]);
  const [filter, setFilter] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [message, setMessage] = createSignal('');
  const [manualId, setManualId] = createSignal('');
  let autoFetchTimer: ReturnType<typeof setTimeout> | undefined;
  let lastAutoFetch = '';

  // Fetch once automatically as soon as credentials are available, but never
  // overwrite an existing selection (opening an old provider must not reset it).
  createEffect(() => {
    const signature = [config.kind, config.providerId, config.baseUrl ?? '', config.apiKey].join('|');
    if (autoFetchTimer) clearTimeout(autoFetchTimer);
    if (!config.apiKey.trim() || config.models.length > 0) return;
    if (signature === lastAutoFetch) return;
    autoFetchTimer = setTimeout(() => {
      lastAutoFetch = signature;
      void fetchProbe();
    }, 800);
  });
  onCleanup(() => {
    if (autoFetchTimer) clearTimeout(autoFetchTimer);
  });

  const fetchProbe = async () => {
    setBusy(true);
    setMessage('');
    try {
      const models = await probeModels({
        kind: config.kind,
        providerId: config.providerId,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        headers: config.headers,
      });
      setCatalog(
        models.map((model) => ({
          id: model.id,
          name: model.label ?? model.id,
          contextWindow: 128000,
          maxTokens: 8192,
          vision: false,
          thinking: false,
        })),
      );
      // Default to selecting everything the provider reports.
      setConfig(
        'models',
        models.map((model) => ({ id: model.id, label: model.label })),
      );
    } catch {
      setMessage(t('providers.probeFailed'));
    } finally {
      setBusy(false);
    }
  };

  const isSelected = (id: string) => config.models.some((model) => model.id === id);

  const toggleModel = (model: ModelInfo) => {
    if (isSelected(model.id)) {
      setConfig('models', config.models.filter((entry) => entry.id !== model.id));
      return;
    }
    setConfig('models', [
      ...config.models,
      {
        id: model.id,
        label: model.name,
        vision: model.vision,
        thinking: model.thinking,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
      },
    ]);
  };

  const addManual = () => {
    const id = manualId().trim();
    if (!id || isSelected(id)) return;
    setConfig('models', [...config.models, { id, label: id }]);
    setManualId('');
  };

  const save = () => {
    if (busy()) return;
    const label =
      config.label.trim() ||
      (config.kind === 'builtin' ? knownProviderLabel(config.providerId) : 'Provider');
    if (config.kind !== 'builtin' && !config.baseUrl?.trim()) {
      setMessage(t('providers.baseUrlHint'));
      return;
    }
    if (config.models.length === 0 && config.kind !== 'builtin') {
      setMessage(t('providers.noModels'));
      return;
    }
    void actions.upsertProvider({ ...config, label });
  };

  const visibleCatalog = () => {
    const needle = filter().toLowerCase();
    return catalog()
      .filter(
        (model) =>
          !needle ||
          model.id.toLowerCase().includes(needle) ||
          model.name.toLowerCase().includes(needle),
      )
      .slice(0, 300);
  };

  return (
    <div class="card p-3">
      <div class="grid grid-cols-1 gap-2">
        <div>
          <label class="label">{t('providers.kind')}</label>
          <Dropdown
            value={providerTypeValue(config)}
            options={typeOptions()}
            onChange={(value) => {
              const parsed = parseProviderType(value);
              setConfig({
                kind: parsed.kind,
                providerId: parsed.providerId,
                models: [],
                baseUrl: parsed.kind === 'builtin' ? undefined : config.baseUrl,
              });
              setCatalog([]);
            }}
          />
        </div>

        <div>
          <label class="label">{t('providers.label')}</label>
          <input
            class="input"
            value={config.label}
            placeholder={
              config.kind === 'builtin' ? knownProviderLabel(config.providerId) : 'My endpoint'
            }
            onInput={(event) => setConfig('label', event.currentTarget.value)}
          />
        </div>

        <div>
          <label class="label">{t('providers.apiKey')}</label>
          <input
            class="input"
            type="password"
            value={config.apiKey}
            onInput={(event) => setConfig('apiKey', event.currentTarget.value)}
          />
        </div>

        <Show when={config.kind !== 'builtin'}>
          <div>
            <label class="label">{t('providers.baseUrl')}</label>
            <input
              class="input"
              value={config.baseUrl ?? ''}
              placeholder="https://api.example.com/v1"
              onInput={(event) => setConfig('baseUrl', event.currentTarget.value)}
            />
            <p class="mt-1 text-[11px] text-[var(--muted)]">{t('providers.baseUrlHint')}</p>
          </div>
        </Show>

        <div>
          <div class="mb-1 flex items-center justify-between">
            <label class="label mb-0">{t('providers.models')}</label>
            <button
              type="button"
              class="btn btn-ghost text-[11px]"
              onClick={() => void fetchProbe()}
            >
              {busy() ? t('providers.probing') : t('providers.probe')}
            </button>
          </div>

          <Show when={config.models.length > 0}>
            <div class="mb-1 flex flex-wrap gap-1">
              <For each={config.models}>
                {(model) => (
                  <span class="chip">
                    <span>{model.label ?? model.id}</span>
                    <button
                      type="button"
                      class="p-0 text-[11px]"
                      onClick={() =>
                        setConfig('models', config.models.filter((entry) => entry.id !== model.id))
                      }
                    >
                      <X size={11} />
                    </button>
                  </span>
                )}
              </For>
            </div>
          </Show>

          <Show when={catalog().length > 0}>
            <input
              class="input mb-1"
              placeholder={t('providers.modelId')}
              value={filter()}
              onInput={(event) => setFilter(event.currentTarget.value)}
            />
            <div class="max-h-48 overflow-y-auto rounded-lg border border-[var(--border)] p-1">
              <For each={visibleCatalog()}>
                {(model) => (
                  <label class="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-[12px] hover:bg-[var(--panel-2)]">
                    <input
                      type="checkbox"
                      checked={isSelected(model.id)}
                      onChange={() => toggleModel(model)}
                    />
                    <span class="truncate">{model.name}</span>
                    <span class="ml-auto text-[10px] text-[var(--muted)]">{model.id}</span>
                  </label>
                )}
              </For>
            </div>
          </Show>
        </div>

        <div>
          <label class="label">{t('providers.addModel')}</label>
          <div class="flex gap-1">
            <input
              class="input"
              placeholder={t('providers.modelId')}
              value={manualId()}
              onInput={(event) => setManualId(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') addManual();
              }}
            />
            <button type="button" class="btn shrink-0" onClick={addManual}>
              {t('common.add')}
            </button>
          </div>
        </div>

        <label class="flex items-center gap-2 text-[12px]">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(event) => setConfig('enabled', event.currentTarget.checked)}
          />
          {t('providers.enabled')}
        </label>

        <Show when={message()}>
          <p class="text-[11px] text-[var(--danger)]">{message()}</p>
        </Show>

        <p class="text-[11px] text-[var(--muted)]">{t('providers.saveHint')}</p>

        <div class="flex justify-end gap-1">
          <button type="button" class="btn" onClick={() => actions.setEditingProvider(null)}>
            {t('common.cancel')}
          </button>
          <button type="button" class="btn btn-primary" onClick={save}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}

function ProvidersTab() {
  const editing = () => state.providers.find((provider) => provider.id === state.editingProviderId);

  const subtitle = (provider: ProviderConfig) =>
    provider.kind === 'builtin'
      ? knownProviderLabel(provider.providerId)
      : t('providers.kindCompatible', { kind: provider.kind === 'openai-compatible' ? 'OpenAI' : 'Anthropic' });

  return (
    <div class="flex flex-col gap-2">
      <Show when={state.editingProviderId === 'new'}>
        <ProviderEditor initial={blankConfig()} />
      </Show>
      <Show when={editing()}>{(provider) => <ProviderEditor initial={provider()} />}</Show>

      <Show when={state.providers.length === 0 && state.editingProviderId !== 'new'}>
        <p class="text-[12px] text-[var(--muted)]">{t('providers.empty')}</p>
      </Show>

      <For each={state.providers}>
        {(provider) => (
          <div class="card flex items-center gap-2 p-2">
            <div class="min-w-0 flex-1">
              <div class="truncate text-[13px] font-medium">
                {provider.label || knownProviderLabel(provider.providerId)}
              </div>
              <div class="text-[11px] text-[var(--muted)]">
                {subtitle(provider)} · {provider.models.length} {t('providers.models').toLowerCase()}
                {provider.enabled ? '' : ' · off'}
              </div>
            </div>
            <button
              type="button"
              class="btn btn-ghost text-[11px]"
              onClick={() => {
                const first = modelsFor(provider.id)[0]?.id ?? provider.models[0]?.id ?? '';
                void actions.saveSettings({
                  ...state.settings,
                  defaultProviderConfigId: provider.id,
                  defaultModelId: first,
                });
                actions.selectModel(provider.id, first);
              }}
            >
              {t('providers.default')}
            </button>
            <button
              type="button"
              class="btn btn-ghost text-[11px]"
              onClick={() => actions.setEditingProvider(provider.id)}
            >
              {t('common.edit')}
            </button>
            <ConfirmButton
              class="btn btn-ghost btn-danger text-[11px]"
              message={t('providers.deleteConfirm')}
              onConfirm={() => void actions.removeProvider(provider.id)}
            >
              {t('common.delete')}
            </ConfirmButton>
          </div>
        )}
      </For>

      <button
        type="button"
        class="btn"
        onClick={() => {
          if (state.editingProviderId) actions.setEditingProvider(null);
          else actions.setEditingProvider('new');
        }}
      >
        {t('providers.add')}
      </button>
    </div>
  );
}

function GeneralTab() {
  const [draft, setDraft] = createStore<Settings>(plain(state.settings));
  const [blocklist, setBlocklist] = createSignal(state.settings.pageContext.blocklist.join('\n'));

  const save = () => {
    void actions.saveSettings({
      ...draft,
      pageContext: {
        ...draft.pageContext,
        blocklist: blocklist()
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      },
    });
  };

  const localeOptions = (): DropdownOption[] => [
    { value: 'auto', label: t('general.languageAuto') },
    { value: 'en', label: 'English' },
    { value: 'zh-CN', label: '简体中文' },
  ];

  const themeOptions = (): DropdownOption[] => [
    { value: 'auto', label: t('general.themeAuto') },
    { value: 'light', label: t('general.themeLight') },
    { value: 'dark', label: t('general.themeDark') },
  ];

  const sendKeyOptions = (): DropdownOption[] => [
    { value: 'enter', label: t('general.sendKeyEnter') },
    { value: 'mod+enter', label: t('general.sendKeyMod') },
  ];

  const thinkingOptions = (): DropdownOption[] =>
    ['off', 'low', 'medium', 'high'].map((value) => ({ value, label: value }));

  return (
    <div class="flex flex-col gap-3">
      <div>
        <label class="label">{t('general.language')}</label>
        <Dropdown
          value={draft.locale}
          options={localeOptions()}
          onChange={(value) => setDraft('locale', value as Settings['locale'])}
        />
      </div>

      <div>
        <label class="label">{t('general.theme')}</label>
        <Dropdown
          value={draft.theme}
          options={themeOptions()}
          onChange={(value) => setDraft('theme', value as Settings['theme'])}
        />
      </div>

      <div>
        <label class="label">{t('general.sendKey')}</label>
        <Dropdown
          value={draft.sendKey}
          options={sendKeyOptions()}
          onChange={(value) => setDraft('sendKey', value as Settings['sendKey'])}
        />
      </div>

      <div>
        <label class="label">{t('general.thinking')}</label>
        <Dropdown
          value={draft.thinkingDefault}
          options={thinkingOptions()}
          onChange={(value) => setDraft('thinkingDefault', value as Settings['thinkingDefault'])}
        />
      </div>

      <div>
        <label class="label">{t('general.systemPrompt')}</label>
        <textarea
          class="input min-h-[96px] resize-y"
          value={draft.defaultSystemPrompt}
          onInput={(event) => setDraft('defaultSystemPrompt', event.currentTarget.value)}
        />
      </div>

      <div class="card p-2">
        <div class="mb-1 text-[12px] font-medium">{t('general.context')}</div>
        <label class="flex items-center gap-2 text-[12px]">
          <input
            type="checkbox"
            checked={draft.pageContext.enabled}
            onChange={(event) => setDraft('pageContext', 'enabled', event.currentTarget.checked)}
          />
          {t('general.contextEnabled')}
        </label>
        <label class="mt-1 flex items-center gap-2 text-[12px]">
          <input
            type="checkbox"
            checked={draft.pageContext.autoAttach}
            onChange={(event) => setDraft('pageContext', 'autoAttach', event.currentTarget.checked)}
          />
          {t('general.autoAttach')}
        </label>
        <div class="mt-2">
          <label class="label">{t('general.maxChars')}</label>
          <input
            class="input"
            type="number"
            min="1000"
            step="1000"
            value={draft.pageContext.maxChars}
            onInput={(event) =>
              setDraft('pageContext', 'maxChars', Number(event.currentTarget.value) || 30000)
            }
          />
        </div>
        <div class="mt-2">
          <label class="label">{t('general.blocklist')}</label>
          <textarea
            class="input min-h-[64px] resize-y"
            value={blocklist()}
            placeholder={t('general.blocklistHint')}
            onInput={(event) => setBlocklist(event.currentTarget.value)}
          />
        </div>
      </div>

      <div class="card p-2">
        <div class="mb-1 text-[12px] font-medium">{t('general.selectionActions')}</div>
        <div class="mt-2 flex flex-col gap-2">
          <For each={draft.selectionActions}>
            {(action, index) => (
              <div class="flex flex-col gap-1">
                <div class="flex gap-1">
                  <input
                    class="input"
                    value={selectionActionLabel(action)}
                    onInput={(event) => {
                      setDraft('selectionActions', index(), 'label', event.currentTarget.value);
                      setDraft('selectionActions', index(), 'id', undefined);
                    }}
                  />
                  <button
                    type="button"
                    class="btn btn-ghost btn-danger"
                    onClick={() =>
                      setDraft(
                        'selectionActions',
                        draft.selectionActions.filter((_, position) => position !== index()),
                      )
                    }
                  >
                    <X size={13} />
                  </button>
                </div>
                <textarea
                  class="input min-h-[56px] resize-y font-mono text-[11px]"
                  value={action.promptTemplate}
                  onInput={(event) =>
                    setDraft(
                      'selectionActions',
                      index(),
                      'promptTemplate',
                      event.currentTarget.value,
                    )
                  }
                />
              </div>
            )}
          </For>
          <button
            type="button"
            class="btn"
            onClick={() =>
              setDraft('selectionActions', [
                ...draft.selectionActions,
                { label: 'Action', promptTemplate: '{{selection}}' },
              ])
            }
          >
            {t('common.add')}
          </button>
        </div>
      </div>

      <label class="flex items-center gap-2 text-[12px]">
        <input
          type="checkbox"
          checked={draft.showUsage}
          onChange={(event) => setDraft('showUsage', event.currentTarget.checked)}
        />
        {t('general.showUsage')}
      </label>

      <button type="button" class="btn btn-primary self-end" onClick={save}>
        {t('common.save')}
      </button>
    </div>
  );
}

function AboutTab() {
  const version = browser.runtime.getManifest().version;
  return (
    <div class="flex flex-col gap-3 text-[12px]">
      <div>
        <span class="text-[var(--muted)]">{t('about.version')}: </span>
        {version}
      </div>
      <p class="text-[var(--muted)]">{t('about.security')}</p>
      <ConfirmButton
        class="btn btn-danger self-start"
        message={t('about.clearDataConfirm')}
        onConfirm={() => void actions.clearAllData()}
      >
        {t('about.clearData')}
      </ConfirmButton>
    </div>
  );
}

export function SettingsView() {
  const tabs = [
    { id: 'general', label: t('settings.general') },
    { id: 'providers', label: t('settings.providers') },
    { id: 'about', label: t('settings.about') },
  ] as const;

  return (
    <div class="flex flex-1 flex-col overflow-hidden">
      <div class="flex gap-1 border-b border-[var(--border)] px-2 py-1">
        <For each={tabs}>
          {(tab) => (
            <button
              type="button"
              class={`btn btn-ghost text-[12px] ${
                state.settingsTab === tab.id ? 'bg-[var(--panel-2)] font-semibold' : ''
              }`}
              onClick={() => actions.setSettingsTab(tab.id)}
            >
              {tab.label}
            </button>
          )}
        </For>
      </div>
      <div class="flex-1 overflow-y-auto p-3">
        <Show when={state.settingsTab === 'general'}>
          <GeneralTab />
        </Show>
        <Show when={state.settingsTab === 'providers'}>
          <ProvidersTab />
        </Show>
        <Show when={state.settingsTab === 'about'}>
          <AboutTab />
        </Show>
      </div>
    </div>
  );
}
