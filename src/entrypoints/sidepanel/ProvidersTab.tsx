import { For, Show } from 'solid-js';
import { ArrowLeft } from 'lucide-solid';
import type { ProviderConfig } from '@/core/types';
import { knownProviderLabel } from '@/core/providers';
import { ConfirmButton } from '@/ui/ConfirmButton';
import { actions, state } from './store';
import { ProviderEditor, blankConfig } from './ProviderEditor';
import { t } from '@/i18n';

function ProvidersList() {
  const subtitle = (provider: ProviderConfig) =>
    provider.kind === 'builtin'
      ? knownProviderLabel(provider.providerId)
      : t('providers.kindCompatible', {
          kind: provider.kind === 'openai-compatible' ? 'OpenAI' : 'Anthropic',
        });

  return (
    <div class="flex flex-col gap-2">
      <Show when={state.providers.length === 0}>
        <p class="text-[12px] text-[var(--muted)]">{t('providers.empty')}</p>
      </Show>

      <For each={state.providers}>
        {(provider) => {
          const isDefault = () => state.settings.defaultProviderConfigId === provider.id;
          return (
            <div
              class={`card flex items-center gap-2 p-2 ${
                isDefault() ? 'border-[var(--accent)]' : ''
              }`}
            >
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1">
                  <span class="truncate text-[13px] font-medium">
                    {provider.label || knownProviderLabel(provider.providerId)}
                  </span>
                  <Show when={isDefault()}>
                    <span class="shrink-0 rounded-full border border-[var(--accent)] px-1.5 text-[10px] text-[var(--accent)]">
                      {t('providers.default')}
                    </span>
                  </Show>
                </div>
                <div class="text-[11px] text-[var(--muted)]">
                  {subtitle(provider)} · {provider.models.length} {t('providers.models').toLowerCase()}
                  {provider.enabled ? '' : ' · off'}
                </div>
              </div>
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
          );
        }}
      </For>

      <button type="button" class="btn" onClick={() => actions.setEditingProvider('new')}>
        {t('providers.add')}
      </button>
    </div>
  );
}

export function ProvidersTab() {
  const editing = () => state.providers.find((provider) => provider.id === state.editingProviderId);

  return (
    <Show when={state.editingProviderId} fallback={<ProvidersList />}>
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            title={t('common.back')}
            aria-label={t('common.back')}
            onClick={() => actions.requestLeave(() => actions.setEditingProvider(null))}
          >
            <ArrowLeft size={15} />
          </button>
          <span class="truncate text-[13px] font-medium">
            {state.editingProviderId === 'new' ? t('providers.add') : t('providers.editTitle')}
          </span>
        </div>
        <ProviderEditor
          initial={state.editingProviderId === 'new' ? blankConfig() : (editing() ?? blankConfig())}
        />
      </div>
    </Show>
  );
}
