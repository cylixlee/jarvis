import { For, createSignal } from 'solid-js';
import { X } from 'lucide-solid';
import type { SelectionAction, Settings } from '@/core/types';
import { knownProviderLabel } from '@/core/providers';
import { selectionActionLabel } from '@/core/selection';
import { plain } from '@/core/plain';
import { Dropdown, type DropdownOption } from '@/ui/Dropdown';
import { actions, modelsFor, state } from './store';
import { t } from '@/i18n';

function debounce(fn: () => void, delay = 400): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, delay);
  };
}

/** General settings apply immediately; free-text fields persist after a pause. */
export function GeneralTab() {
  const settings = () => state.settings;

  const [systemPrompt, setSystemPrompt] = createSignal(settings().defaultSystemPrompt);
  const [maxChars, setMaxChars] = createSignal(String(settings().pageContext.maxChars));
  const [blocklist, setBlocklist] = createSignal(settings().pageContext.blocklist.join('\n'));
  const [actionsDraft, setActionsDraft] = createSignal<SelectionAction[]>(
    plain(settings().selectionActions),
  );

  const persistSystemPrompt = debounce(() => {
    void actions.saveSettings({ ...state.settings, defaultSystemPrompt: systemPrompt() });
  });
  const persistMaxChars = debounce(() => {
    const value = Number(maxChars()) || 30000;
    void actions.saveSettings({
      ...state.settings,
      pageContext: { ...state.settings.pageContext, maxChars: value },
    });
  });
  const persistBlocklist = debounce(() => {
    void actions.saveSettings({
      ...state.settings,
      pageContext: {
        ...state.settings.pageContext,
        blocklist: blocklist()
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      },
    });
  });
  const persistActions = debounce(() => {
    void actions.saveSettings({ ...state.settings, selectionActions: actionsDraft() });
  });

  const apply = (patch: Partial<Settings>) => {
    void actions.saveSettings({ ...state.settings, ...patch });
  };

  const applyPageContext = (patch: Partial<Settings['pageContext']>) => {
    void actions.saveSettings({
      ...state.settings,
      pageContext: { ...state.settings.pageContext, ...patch },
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

  const defaultModelOptions = (): DropdownOption[] =>
    state.providers
      .filter((provider) => provider.enabled)
      .flatMap((provider) =>
        modelsFor(provider.id).map((model) => ({
          value: `${provider.id}::${model.id}`,
          label: `${provider.label || knownProviderLabel(provider.providerId)} · ${model.name}`,
        })),
      );

  const defaultModelValue = () => {
    const { defaultProviderConfigId, defaultModelId } = settings();
    return defaultProviderConfigId && defaultModelId
      ? `${defaultProviderConfigId}::${defaultModelId}`
      : '';
  };

  const updateAction = (index: number, patch: Partial<SelectionAction>) => {
    setActionsDraft(
      actionsDraft().map((action, position) =>
        position === index ? { ...action, ...patch } : action,
      ),
    );
    persistActions();
  };

  return (
    <div class="flex flex-col gap-3">
      <div>
        <label class="label">{t('general.language')}</label>
        <Dropdown
          value={settings().locale}
          options={localeOptions()}
          onChange={(value) => apply({ locale: value as Settings['locale'] })}
        />
      </div>

      <div>
        <label class="label">{t('general.theme')}</label>
        <Dropdown
          value={settings().theme}
          options={themeOptions()}
          onChange={(value) => apply({ theme: value as Settings['theme'] })}
        />
      </div>

      <div>
        <label class="label">{t('general.sendKey')}</label>
        <Dropdown
          value={settings().sendKey}
          options={sendKeyOptions()}
          onChange={(value) => apply({ sendKey: value as Settings['sendKey'] })}
        />
      </div>

      <div>
        <label class="label">{t('general.thinking')}</label>
        <Dropdown
          value={settings().thinkingDefault}
          options={thinkingOptions()}
          onChange={(value) => apply({ thinkingDefault: value as Settings['thinkingDefault'] })}
        />
      </div>

      <div>
        <label class="label">{t('general.defaultModel')}</label>
        <Dropdown
          value={defaultModelValue()}
          options={defaultModelOptions()}
          placeholder={t('chat.selectModel')}
          onChange={(value) => {
            const [configId, ...rest] = value.split('::');
            const modelId = rest.join('::');
            if (!configId || !modelId) return;
            apply({ defaultProviderConfigId: configId, defaultModelId: modelId });
          }}
        />
      </div>

      <div>
        <label class="label">{t('general.systemPrompt')}</label>
        <textarea
          class="input min-h-[96px] resize-y"
          value={systemPrompt()}
          onInput={(event) => {
            setSystemPrompt(event.currentTarget.value);
            persistSystemPrompt();
          }}
        />
      </div>

      <div class="card p-2">
        <div class="mb-1 text-[12px] font-medium">{t('general.context')}</div>
        <label class="flex items-center gap-2 text-[12px]">
          <input
            type="checkbox"
            checked={settings().pageContext.enabled}
            onChange={(event) => applyPageContext({ enabled: event.currentTarget.checked })}
          />
          {t('general.contextEnabled')}
        </label>
        <label class="mt-1 flex items-center gap-2 text-[12px]">
          <input
            type="checkbox"
            checked={settings().pageContext.autoAttach}
            onChange={(event) => applyPageContext({ autoAttach: event.currentTarget.checked })}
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
            value={maxChars()}
            onInput={(event) => {
              setMaxChars(event.currentTarget.value);
              persistMaxChars();
            }}
          />
        </div>
        <div class="mt-2">
          <label class="label">{t('general.blocklist')}</label>
          <textarea
            class="input min-h-[64px] resize-y"
            value={blocklist()}
            placeholder={t('general.blocklistHint')}
            onInput={(event) => {
              setBlocklist(event.currentTarget.value);
              persistBlocklist();
            }}
          />
        </div>
      </div>

      <div class="card p-2">
        <div class="mb-1 text-[12px] font-medium">{t('general.selectionActions')}</div>
        <div class="mt-2 flex flex-col gap-2">
          <For each={actionsDraft()}>
            {(action, index) => (
              <div class="flex flex-col gap-1">
                <div class="flex gap-1">
                  <input
                    class="input"
                    value={selectionActionLabel(action)}
                    onInput={(event) =>
                      updateAction(index(), {
                        label: event.currentTarget.value,
                        id: undefined,
                      })
                    }
                  />
                  <button
                    type="button"
                    class="btn btn-ghost btn-danger"
                    onClick={() => {
                      setActionsDraft(actionsDraft().filter((_, position) => position !== index()));
                      persistActions();
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
                <textarea
                  class="input min-h-[56px] resize-y font-mono text-[11px]"
                  value={action.promptTemplate}
                  onInput={(event) =>
                    updateAction(index(), { promptTemplate: event.currentTarget.value })
                  }
                />
              </div>
            )}
          </For>
          <button
            type="button"
            class="btn"
            onClick={() => {
              setActionsDraft([
                ...actionsDraft(),
                { label: t('selection.custom'), promptTemplate: '{{selection}}' },
              ]);
              persistActions();
            }}
          >
            {t('common.add')}
          </button>
        </div>
      </div>

      <label class="flex items-center gap-2 text-[12px]">
        <input
          type="checkbox"
          checked={settings().showUsage}
          onChange={(event) => apply({ showUsage: event.currentTarget.checked })}
        />
        {t('general.showUsage')}
      </label>
    </div>
  );
}
