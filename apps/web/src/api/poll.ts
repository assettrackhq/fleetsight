/** What `pollWhileVisible` reads of the page: a hidden tab is not looking at the answer. */
interface Page {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

/**
 * Calls `tick` every `every` ms, but not while the tab is hidden, and once when it becomes visible
 * again, so a tab that was away for an hour shows a fresh answer instead of waiting for its next
 * turn. Returns what stops it.
 */
export function pollWhileVisible(
  every: number,
  tick: () => void,
  page: Page = document,
): () => void {
  const start = () =>
    setInterval(() => {
      if (page.visibilityState !== 'hidden') tick();
    }, every);
  let timer = start();
  const back = () => {
    if (page.visibilityState === 'visible') {
      // The old timer would otherwise tick again as soon as its already-due turn came.
      clearInterval(timer);
      timer = start();
      tick();
    }
  };
  page.addEventListener('visibilitychange', back);
  return () => {
    clearInterval(timer);
    page.removeEventListener('visibilitychange', back);
  };
}
