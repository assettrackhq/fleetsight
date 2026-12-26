// How a table's column choice is kept: the columns it shows and every column it has met, so a column
// added after the choice was saved takes its default instead of staying hidden for good.
import type { Codec } from '@/lib/persist';

/** `seen` is null on a choice saved before it was kept, as a bare comma list of the shown keys. */
type Choice = { shown: string[]; seen: string[] | null };

const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === 'string');

/** Nothing saved is '' and means the defaults; an old comma list kept no columns as ','. */
export const CHOICE: Codec<Choice | null> = {
  decode: (raw) => {
    if (!raw) return null;
    if (!raw.startsWith('{')) return { shown: raw.split(',').filter(Boolean), seen: null };
    try {
      const { shown, seen } = JSON.parse(raw);
      return strings(shown) && (seen === null || strings(seen)) ? { shown, seen } : null;
    } catch {
      return null;
    }
  },
  encode: (choice) => (choice ? JSON.stringify(choice) : ''),
};

/**
 * The keys a choice shows: the ones it chose, and each column it has not met that is on by default.
 * An old choice kept only what it showed, so a default-on column it leaves out counts as one added
 * since (a hidden one cannot be told apart from it), and a column off by default stays off. An old
 * choice of none has met every column: Clear stays clear.
 */
export function chosenOf(choice: Choice, keys: string[], on: (key: string) => boolean) {
  const met = (key: string) => (choice.seen ? choice.seen.includes(key) : !choice.shown.length);
  return [...choice.shown, ...keys.filter((k) => on(k) && !choice.shown.includes(k) && !met(k))];
}

/** The choice to save: what is shown now, having met every column shown or met before and now. */
export const chose = (before: Choice | null, shown: string[], keys: string[]): Choice => ({
  shown,
  seen: [...new Set([...(before?.seen ?? []), ...(before?.shown ?? []), ...keys])],
});

/** What is chosen of the columns offered, with the chosen ones `absent` from the table kept. */
export const withAbsent = (next: string[], chosen: string[], absent: string[]): string[] => [
  ...next.filter((k) => !absent.includes(k)),
  ...chosen.filter((k) => absent.includes(k)),
];
