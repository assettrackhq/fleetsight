// How often the console asks again and how many rows it asks for at once, named once so two screens
// showing the same thing refresh together and no URL carries a bare count.
import { MINUTE_MS, SECOND_MS } from '@fleetsight-core/contract';

export const POLL_MS = {
  /** Something in flight the person is waiting on: a pull, a recording, an open event. */
  live: 5 * SECOND_MS,
  /** The unit on screen and the fleet on the map. */
  near: 15 * SECOND_MS,
  /** Counts, sensors and lists that change while the screen is open. */
  steady: 30 * SECOND_MS,
  /** Boards and charts over hours or days. */
  slow: MINUTE_MS,
} as const;

/** Sizes the console asks for; the install caps each at its own most, so a larger ask is cut there. */
export const PAGE_SIZE = {
  /** Only the total is read. */
  count: 1,
  /** The latest few. */
  few: 10,
  /** A list read page by page. */
  list: 50,
  /** What one period on a timeline holds. */
  period: 100,
  /** A strip drawn whole: the install's usual most. */
  strip: 200,
} as const;
