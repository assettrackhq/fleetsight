// Putting picked chips in order by hand, on a unit's card and over the unit list: a chip is dragged
// by mouse or touch between places marked `data-slot`, or moved with Alt and an arrow.

import { type KeyboardEvent, type RefObject, useEffect, useRef } from 'react';
import { moveTo } from '@/components/domain/arrange';
import { useDrag } from '../events/drag';
import { shiftChip } from './chips';

export function useChipOrder(
  wrap: RefObject<HTMLElement | null>,
  chips: string[],
  onChips: (next: string[]) => void,
  /** How many places each arrow moves the focused chip, marked `data-chip`. */
  step: Record<string, number>,
) {
  const { drag, start } = useDrag<number>(
    (x, y) => {
      for (const slot of wrap.current?.querySelectorAll<HTMLElement>('[data-slot]') ?? []) {
        const r = slot.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
          return Number(slot.dataset.slot);
      }
      return null;
    },
    (key, to) => onChips(moveTo(chips, chips.indexOf(key), to)),
    true,
  );
  function shift(e: KeyboardEvent, key: string) {
    const by = e.altKey ? step[e.key] : undefined;
    if (!by) return;
    e.preventDefault();
    onChips(shiftChip(chips, key, by));
    // The moved chip is a new node where React put it, and focus does not follow on its own.
    requestAnimationFrame(() =>
      wrap.current?.querySelector<HTMLElement>(`[data-chip="${CSS.escape(key)}"]`)?.focus(),
    );
  }
  return { drag, start, shift };
}

/**
 * Escape leaves editing, not the unit, which monitoring closes on Escape; an open picker and a drag
 * in hand each take their own Escape before this sees it.
 */
export function useLeaveOnEscape(on: boolean, leave: () => void) {
  const now = useRef(leave);
  now.current = leave;
  useEffect(() => {
    if (!on) return;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // A dialog or a menu over the editor goes first, and takes this one itself.
      if (e.target instanceof Element && e.target.closest('dialog, [role=dialog]')) return;
      e.preventDefault();
      e.stopPropagation();
      now.current();
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [on]);
}
