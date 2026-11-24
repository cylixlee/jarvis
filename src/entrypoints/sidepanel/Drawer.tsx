import { For, Show, createSignal } from 'solid-js';
import { actions, state } from './store';
import { relativeTime, t } from '@/i18n';

export function Drawer() {
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [draft, setDraft] = createSignal('');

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
    <Show when={state.drawer}>
      <div class="absolute inset-0 z-20 flex">
        <div class="absolute inset-0 bg-black/30" onClick={() => actions.toggleDrawer(false)} />
        <aside class="relative z-10 flex h-full w-[78%] max-w-[280px] flex-col border-r border-[var(--border)] bg-[var(--panel)]">
          <div class="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
            <span class="text-[13px] font-semibold">{t('nav.chats')}</span>
            <button type="button" class="btn btn-ghost btn-icon" onClick={() => actions.toggleDrawer(false)}>
              ×
            </button>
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
                        <button
                          type="button"
                          class="btn btn-ghost btn-icon opacity-0 group-hover:opacity-100"
                          title={t('chat.delete')}
                          onClick={() => void actions.deleteConversation(conversation.id)}
                        >
                          🗑
                        </button>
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
              class="btn w-full"
              onClick={() => {
                actions.newConversation();
                actions.toggleDrawer(false);
              }}
            >
              ＋ {t('nav.newChat')}
            </button>
          </div>
        </aside>
      </div>
    </Show>
  );
}
