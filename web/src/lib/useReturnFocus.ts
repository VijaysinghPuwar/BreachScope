import { useRef } from 'react';

/**
 * Radix returns focus to a dialog's trigger, but ours open from the keyboard,
 * the map or another component and have none. These handlers remember what had
 * focus and give it back, unless something else has taken it since.
 */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus(event: Event) {
      opener.current = document.activeElement as HTMLElement | null;
      const field = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
        '[data-autofocus]',
      );
      if (!field) return;
      event.preventDefault();
      field.focus();
    },
    onCloseAutoFocus(event: Event) {
      event.preventDefault();
      if (document.activeElement && document.activeElement !== document.body) return;
      const back = opener.current?.isConnected ? opener.current : document.getElementById('main');
      back?.focus({ preventScroll: true });
    },
  };
}
