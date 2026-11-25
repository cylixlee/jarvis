import { For, Show, createSignal } from 'solid-js';
import { Plus, Trash2, X } from 'lucide-solid';
import { ConfirmButton } from '@/ui/ConfirmButton';
import { createPresence } from '@/ui/usePresence';
import { actions, state } from './store';
import { relativeTime, t } from '@/i18n';

export function Drawer() {
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [draft, setDraft] = createSignal('');
  const presence = createPresence(() => state.drawer, 180);

  const startRename = (id: string, title: string) => {
    setRenaming(id);
    setDraft(title);
  };

  const commitRename = () => {
    const id = renaming();
    if (id) void actions.renameConversation(id, draft());
    setRenaming(null);
  };

  return (
    <Show when={presence.mounted()}>
      <div class={`absolute inset-0 z-20 flex ${presence.closing() ? 'pointer-events-none' : ''}`}>
        <div
          class={`absolute inset-0 bg-black/30 ${presence.closing() ? 'ui-fade-out' : 'ui-fade-in'}`}
          onClick={() => actions.toggleDrawer(false)}
        />
        <aside
          class={`relative z-10 flex h-full w-[78%] max-w-[280px] flex-col border-r border-[var(--border)] bg-[var(--panel)] ${
            presence.closing() ? 'ui-slide-out-left' : 'ui-slide-in-left'
          }`}
        >
          <div class="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
            <span class="text-[13px] font-semibold">{t('nav.chats')}</span>
            <div class="flex items-center gap-0.5">
              <Show when={state.conversations.length > 0}>
                <ConfirmButton
                  class="btn btn-ghost btn-icon text-[var(--muted)] hover:text-[var(--danger)]"
                  title={t('about.clearData')}
                  message={t('about.clearDataConfirm')}
                  onConfirm={() => {
                    void actions.clearAllData();
                    actions.toggleDrawer(false);
                  }}
                >
                  <Trash2 size={15} />
                </ConfirmButton>
              </Show>
              <button
                type="button"
                class="btn btn-ghost btn-icon"
                onClick={() => actions.toggleDrawer(false)}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div class="flex-1 overflow-y-auto p-2">
            <Show
              when={state.conversations.length > 0}
              fallback={<p class="px-2 py-4 text-[12px] text-[var(--muted)]">{t('nav.noConversations')}</p>}
            >
              <ul class="flex flex-col gap-1">
                <For each={state.conversations}>
                  {(conversation) => (
                    <li>
                      <div
                        class={`group flex items-center gap-1 rounded-lg px-2 py-1.5 ${
                          conversation.id === state.activeId ? 'bg-[var(--panel-2)]' : ''
                        }`}
                      >
                        <Show
                          when={renaming() === conversation.id}
                          fallback={
                            <button
                              type="button"
                              class="min-w-0 flex-1 text-left"
                              onClick={() => {
                                void actions.openConversation(conversation.id);
                                actions.toggleDrawer(false);
                              }}
                              onDblClick={() => startRename(conversation.id, conversation.title)}
                            >
                              <div class="truncate text-[13px]">
                                {conversation.title || conversation.preview || t('nav.newChat')}
                              </div>
                              <div class="text-[10px] text-[var(--muted)]">
                                {relativeTime(conversation.updatedAt)}
                              </div>
                            </button>
                          }
                        >
                          <input
                            class="input flex-1 py-0.5 text-[12px]"
                            value={draft()}
                            onInput={(event) => setDraft(event.currentTarget.value)}
                            onBlur={commitRename}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') commitRename();
                              if (event.key === 'Escape') setRenaming(null);
                            }}
                          />
                        </Show>
                        <Show when={state.runs[conversation.id]}>
                          <span
                            class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--accent)]"
                            title={t('chat.working')}
                          />
                        </Show>
                        <ConfirmButton
                          class="btn btn-ghost btn-icon opacity-0 group-hover:opacity-100"
                          title={t('chat.delete')}
                          message={t('chat.deleteConfirm')}
                          onConfirm={() => void actions.deleteConversation(conversation.id)}
                        >
                          <Trash2 size={13} />
                        </ConfirmButton>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>

          <div class="border-t border-[var(--border)] p-2">
            <button
              type="button"
              class="btn btn-primary w-full"
              onClick={() => {
                actions.newConversation();
                actions.toggleDrawer(false);
              }}
            >
              <Plus size={14} />
              {t('nav.newChat')}
            </button>
          </div>
        </aside>
      </div>
    </Show>
  );
}
