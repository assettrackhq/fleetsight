// Keeps the fleet map's repaint cheap while it is turned or zoomed: one run per frame, and a
// marker's DOM is touched only when what it shows changed.

/** Runs `run` once on the next frame however many times it is requested before then. */
export function oncePerFrame(
  run: () => void,
  raf: (cb: () => void) => number = (cb) => requestAnimationFrame(cb),
  cancel: (id: number) => void = (id) => cancelAnimationFrame(id),
) {
  let waiting: number | null = null;
  return {
    request() {
      if (waiting !== null) return;
      waiting = raf(() => {
        waiting = null;
        run();
      });
    },
    cancel() {
      if (waiting === null) return;
      cancel(waiting);
      waiting = null;
    },
  };
}

/** Remembers what each element last showed: true when `key` is new for it, and records it. */
export function memory<E extends object>() {
  const seen = new WeakMap<E, string>();
  return (el: E, key: string) => {
    if (seen.get(el) === key) return false;
    seen.set(el, key);
    return true;
  };
}
