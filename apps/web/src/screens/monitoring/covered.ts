import { type RefObject, useLayoutEffect, useState } from 'react';
import { PANE_GAP } from '@/components/ui/full';

/**
 * How far from the left edge the panes floating over the map reach, so the zoom buttons and a
 * framed track keep to the part that is left. Follows panes opening, folding and closing, and the
 * detail window moving: it counts while it sits against the docked pane, not once dragged off.
 * A child marked `data-clear` fills the row without covering the map, as the wall of Live does.
 */
export function useCovered(row: RefObject<HTMLElement | null>): number {
  const [covered, setCovered] = useState(0);
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (row.current !== el) setEl(row.current);
  });
  useLayoutEffect(() => {
    if (!el) {
      setCovered(0);
      return;
    }
    const read = () => {
      const origin = el.getBoundingClientRect().left;
      const boxes = [...el.querySelectorAll(':scope > :not([data-clear])')]
        .map((child) => child.getBoundingClientRect())
        .filter((box) => box.width > 0)
        .sort((a, b) => a.left - b.left);
      let edge = 0;
      for (const box of boxes)
        if (box.left - origin <= edge + 2 * PANE_GAP) edge = Math.max(edge, box.right - origin);
      setCovered(edge === 0 ? 0 : Math.min(Math.round(edge) + PANE_GAP, el.clientWidth));
    };
    const sizes = new ResizeObserver(read);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(el);
      for (const child of el.children) {
        sizes.observe(child);
        // A dragged window changes its style, not its size.
        kids.observe(child, { attributes: true, attributeFilter: ['style'] });
      }
    };
    const kids = new MutationObserver(() => {
      watch();
      read();
    });
    kids.observe(el, { childList: true });
    watch();
    read();
    return () => {
      sizes.disconnect();
      kids.disconnect();
    };
  }, [el]);
  return covered;
}
