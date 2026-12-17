import { type RefObject, useEffect, useState } from 'react';

/** Whether a sideways scroller has more content past its left and right edges. */
export function useScrollEdges(scroller: RefObject<Element | null>) {
  const [edges, setEdges] = useState({ before: false, after: false });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      const before = el.scrollLeft > 1;
      const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((e) => (e.before === before && e.after === after ? e : { before, after }));
    };
    measure();
    el.addEventListener('scroll', measure);
    const seen = new ResizeObserver(measure);
    const watch = () => {
      seen.disconnect();
      seen.observe(el);
      for (const child of el.children) seen.observe(child);
    };
    watch();
    const changed = new MutationObserver(() => {
      watch();
      measure();
    });
    changed.observe(el, { childList: true });
    return () => {
      el.removeEventListener('scroll', measure);
      changed.disconnect();
      seen.disconnect();
    };
  }, [scroller]);
  return edges;
}
