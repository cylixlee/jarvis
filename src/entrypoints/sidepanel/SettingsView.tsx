import { For, Show } from 'solid-js';
import { actions, state } from './store';
import { GeneralTab } from './GeneralTab';
import { ProvidersTab } from './ProvidersTab';
import { AboutTab } from './AboutTab';
import { t } from '@/i18n';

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
              onClick={() => {
                if (state.settingsTab === tab.id) return;
                actions.requestLeave(() => actions.setSettingsTab(tab.id));
              }}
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
