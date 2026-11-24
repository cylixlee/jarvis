import { createEffect, createSignal, onCleanup } from 'solid-js';

/**
 * Keeps an element mounted long enough to play an exit animation.
 * Usage: `<Show when={presence.mounted()}>` and toggle `closing` classes.
 */
export function createPresence(open: () => boolean, duration = 180) {
  const [mounted, setMounted] = createSignal(open());
  const [closing, setClosing] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  createEffect(() => {
    if (open()) {
      clearTimeout(timer);
      setClosing(false);
      setMounted(true);
      return;
    }
    if (!mounted()) return;
    setClosing(true);
    timer = setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, duration);
  });

  onCleanup(() => clearTimeout(timer));

  return { mounted, closing };
}
