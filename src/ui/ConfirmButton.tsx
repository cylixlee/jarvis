import { Show, createSignal, type JSX } from 'solid-js';
import { t } from '@/i18n';

interface ConfirmButtonProps {
  children: JSX.Element;
  message: string;
  onConfirm: () => void;
  class?: string;
  title?: string;
}

/** A styled replacement for window.confirm(), anchored on the trigger itself. */
export function ConfirmButton(props: ConfirmButtonProps) {
  const [open, setOpen] = createSignal(false);

  return (
    <>
      <button
        type="button"
        class={props.class ?? 'btn'}
        title={props.title}
        onClick={() => setOpen(true)}
      >
        {props.children}
      </button>
      <Show when={open()}>
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setOpen(false)}
        >
          <div class="card w-full max-w-xs p-3" onClick={(event) => event.stopPropagation()}>
            <p class="text-[13px] leading-relaxed">{props.message}</p>
            <div class="mt-3 flex justify-end gap-1">
              <button type="button" class="btn" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                class="btn btn-danger-solid"
                onClick={() => {
                  setOpen(false);
                  props.onConfirm();
                }}
              >
                {t('common.confirm')}
              </button>
            </div>
          </div>
        </div>
      </Show>
    </>
  );
}
