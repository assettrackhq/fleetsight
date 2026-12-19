// Page-wide single keys: who may take them, and J/K stepping through a list with a row open.
import { useEffect, useRef } from 'react';

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const OVERLAY =
  'dialog[open], [role=dialog], [role=menu], [role=listbox], [data-radix-popper-content-wrapper]';

/** Whether a dialog or menu is open and so takes the keys before the page does. */
export function overlayOpen() {
  return document.querySelector(OVERLAY) !== null;
}

/** Whether this browser runs on a Mac: the console shows ⌘ there and Ctrl elsewhere. */
export function isMac() {
  return (
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
  );
}

/** Whether a key press is the Settings shortcut: ⌘, on a Mac, Ctrl+, elsewhere. */
export function settingsShortcut(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  mac = isMac(),
) {
  if (e.key !== ',' || e.altKey || e.shiftKey) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** Whether a bare key belongs to the page: nobody is typing and no dialog or menu holds the keys. */
export function keysFree(e: KeyboardEvent) {
  if ((e.target as HTMLElement | null)?.closest(EDITABLE)) return false;
  return !overlayOpen();
}

/**
 * J and K open the next and the previous row while one of `ids` is open. Only letters: the arrows
 * scroll the page and seek the player.
 */
export function useStepKeys(
  ids: readonly string[],
  open: string | null | undefined,
  go: (id: string) => void,
) {
  const latest = useRef({ ids, open, go });
  latest.current = { ids, open, go };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const by = e.key === 'j' ? 1 : e.key === 'k' ? -1 : 0;
      if (!by || !keysFree(e)) return;
      const { ids, open, go } = latest.current;
      const at = open ? ids.indexOf(open) : -1;
      if (at < 0) return;
      const next = ids[at + by];
      if (!next) return;
      e.preventDefault();
      go(next);
      requestAnimationFrame(() =>
        document.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }),
      );
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
}
