import { Show, Suspense, lazy, onMount } from 'solid-js';
import { ArrowLeft, Menu, Plus, Settings, X } from 'lucide-solid';
import { t } from '@/i18n';
import { Drawer } from './Drawer';
import { MessageList } from './MessageList';
import { Composer } from './Composer';
import { createPresence } from '@/ui/usePresence';
import { actions, activeConversation, state } from './store';

const SettingsView = lazy(() =>
  import('./SettingsView').then((module) => ({ default: module.SettingsView })),
);

function Onboarding() {
  return (
    <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <div class="text-[16px] font-semibold">{t('onboarding.title')}</div>
      <p class="max-w-[280px] text-[12px] text-[var(--muted)]">{t('onboarding.body')}</p>
      <button
        type="button"
        class="btn btn-primary"
        onClick={() => actions.setSettingsTab('providers')}
      >
        {t('onboarding.cta')}
      </button>
    </div>
  );
}

export default function App() {
  onMount(() => {
    void actions.init();
  });

  const leavePresence = createPresence(() => state.leavePrompt, 150);

  const title = () => {
    if (state.view === 'settings') return t('settings.title');
    const conversation = activeConversation();
    return conversation?.title || conversation?.preview || t('app.name');
  };

  return (
    <div class="relative flex h-full flex-col bg-[var(--bg)] text-[var(--fg)]">
      <header class="flex items-center gap-1 border-b border-[var(--border)] bg-[var(--panel)] px-2 py-1.5">
        <button
          type="button"
          class="btn btn-ghost btn-icon"
          title={state.view === 'settings' ? t('common.back') : t('nav.chats')}
          aria-label={state.view === 'settings' ? t('common.back') : t('nav.chats')}
          onClick={() =>
            state.view === 'settings'
              ? actions.requestLeave(() => actions.setView('chat'))
              : actions.toggleDrawer()
          }
        >
          {state.view === 'settings' ? <ArrowLeft size={16} /> : <Menu size={16} />}
        </button>
        <div class="min-w-0 flex-1 truncate text-[13px] font-medium">{title()}</div>
        <button
          type="button"
          class="btn btn-ghost btn-icon"
          title={t('nav.newChat')}
          aria-label={t('nav.newChat')}
          onClick={() => actions.requestLeave(() => actions.newConversation())}
        >
          <Plus size={16} />
        </button>
        <button
          type="button"
          class={`btn btn-ghost btn-icon ${state.view === 'settings' ? 'text-[var(--accent)]' : ''}`}
          title={t('nav.settings')}
          aria-label={t('nav.settings')}
          onClick={() =>
            state.view === 'settings'
              ? actions.requestLeave(() => actions.setView('chat'))
              : actions.setView('settings')
          }
        >
          <Settings size={16} />
        </button>
      </header>

      <Show
        when={state.ready}
        fallback={
          <div class="flex flex-1 items-center justify-center text-[12px] text-[var(--muted)]">
            {t('common.loading')}
          </div>
        }
      >
        <Show
          when={state.view === 'settings'}
          fallback={
            <Show when={state.providers.length > 0} fallback={<Onboarding />}>
              <MessageList />
              <div class="relative">
                <Show when={state.toast}>
                  <div class="pointer-events-none absolute bottom-full left-1/2 mb-2 -translate-x-1/2 whitespace-nowrap ui-fade-in rounded-full bg-[var(--fg)] px-3 py-1 text-[11px] text-[var(--bg)] opacity-90">
                    {state.toast}
                  </div>
                </Show>
                <Composer />
              </div>
            </Show>
          }
        >
          <div class="relative flex min-h-0 flex-1 flex-col">
            <Suspense fallback={<div class="flex-1" />}>
              <SettingsView />
            </Suspense>
            <Show when={state.toast}>
              <div class="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap ui-fade-in rounded-full bg-[var(--fg)] px-3 py-1 text-[11px] text-[var(--bg)] opacity-90">
                {state.toast}
              </div>
            </Show>
          </div>
        </Show>
      </Show>

      <Show when={state.error}>
        <div class="flex items-start gap-2 border-t border-[var(--danger)] bg-[var(--panel)] px-3 py-1 text-[12px] text-[var(--danger)]">
          <span class="flex-1">{state.error}</span>
          <button type="button" class="btn btn-ghost btn-icon" onClick={() => actions.clearError()}>
            <X size={13} />
          </button>
        </div>
      </Show>

      <Show when={leavePresence.mounted()}>
        <div
          class={`fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 ${
            leavePresence.closing() ? 'ui-fade-out' : 'ui-fade-in'
          }`}
        >
          <div
            class={`card w-full max-w-xs p-3 ${
              leavePresence.closing() ? 'ui-pop-out' : 'ui-pop-in'
            }`}
          >
            <p class="text-[13px] leading-relaxed">{t('providers.unsaved')}</p>
            <div class="mt-3 flex justify-end gap-1">
              <button type="button" class="btn" onClick={() => actions.cancelLeave()}>
                {t('common.cancel')}
              </button>
              <button type="button" class="btn btn-danger-solid" onClick={() => actions.discardLeave()}>
                {t('providers.discard')}
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Drawer />
    </div>
  );
}
