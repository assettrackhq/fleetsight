// Which intervals a recompute rewrites: from its calculator's own cut on, whatever the moment the
// recompute reads from.
import { partitionOf } from './alertZones.js';
import type { Feeder } from './feed.js';
import type { Transition } from './message.js';

/**
 * From when a recompute rewrites each calculator's intervals: `open` holds the begin of every
 * episode still open at the moment asked for, by `cutKey`, and every other calculator is rewritten
 * from `from`. The recompute feeds all of them from the earliest, so one with a later cut may begin
 * in the middle of an episode that is stored whole already: what it makes before its cut is let go.
 */
export type Cuts = { from: string; open: Record<string, string> };

export const cutKey = (type: string, partition: string) => `${type}:${partition}`;

export const cutOf = (cuts: Cuts, type: string, partition: string): number =>
  Date.parse(cuts.open[cutKey(type, partition)] ?? cuts.from);

/// The feeder with the intervals that began before their calculator's cut not written.
export const writingFrom = (feeder: Feeder, cuts: Cuts): Feeder => ({
  ...feeder,
  context: {
    ...feeder.context,
    intervals: {
      ...feeder.context.intervals,
      write: (records) =>
        feeder.context.intervals.write(
          records.filter((r) => r.begin.getTime() >= cutOf(cuts, r.type, r.partition ?? '')),
        ),
    },
  },
});

/// The transitions at or after their calculator's cut. Nothing is open across a cut, so a start and
/// an end each stand on the same side of it as the episode they belong to.
export const madeFrom = (made: Transition[], cuts: Cuts): Transition[] =>
  made.filter(
    (t) =>
      t.timestamp.getTime() >= cutOf(cuts, t.type.replace(/:(start|end)$/, ''), partitionOf(t)),
  );
