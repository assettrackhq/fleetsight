import type { KeyboardEvent } from 'react';

/** Where ArrowDown/ArrowUp lands in a list, wrapping at both ends and starting at either edge. */
export function nextIndex(key: 'ArrowDown' | 'ArrowUp', current: number, count: number) {
  if (count <= 0) return -1;
  if (current < 0) return key === 'ArrowDown' ? 0 : count - 1;
  return (current + (key === 'ArrowDown' ? 1 : -1) + count) % count;
}

/** Arrows move among the popup's controls; a text field keeps them unless it is the search box. */
export function popupKeyDown(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  // A dropdown inside the popup has its own arrows, and its events bubble here through its portal.
  if (e.defaultPrevented) return;
  const where = e.target as HTMLElement;
  if (where.matches('textarea, select, [contenteditable="true"]')) return;
  if (where.matches('input') && !where.hasAttribute('data-popup-search')) return;
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), [role="menuitem"]:not([aria-disabled="true"])',
    ),
  );
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = nextIndex(e.key, at, items.length);
  e.preventDefault();
  items[next]?.focus();
}
