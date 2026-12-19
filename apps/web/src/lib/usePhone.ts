import { useSyncExternalStore } from 'react';

// Below the console's lg breakpoint (64rem), where the sidebar turns into a drawer.
const PHONE = '(width < 64rem)';

const current = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(PHONE).matches
    : false;

/** Whether the console is drawn for a phone rather than a tablet or a desktop. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (tell) => {
      const media = window.matchMedia(PHONE);
      media.addEventListener('change', tell);
      return () => media.removeEventListener('change', tell);
    },
    current,
    current,
  );
}
