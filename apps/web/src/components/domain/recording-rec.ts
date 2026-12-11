// What the app holds of a live recording while it runs and until someone decides about it.

export type Outcome = { at: 'event'; eventId: string } | { at: 'library' } | { at: 'discarded' };

export type Rec = {
  /** Local key: one unit can have an ended recording waiting for a choice and a new one running. */
  key: number;
  id: string | null;
  unitId: string;
  unitName: string;
  startedAt: number;
  /** When the first picture arrived: the time shown counts from here, not from the wait. */
  liveAt: number | null;
  /** The cameras being recorded now. */
  channels: number[];
  names: Record<number, string>;
  /** When it stops by itself; null while it waits for its first picture. */
  until: number | null;
  /** Stops by itself at `until`; false once the timer is removed, leaving only the 30-minute cap. */
  timed: boolean;
  /** Its cameras stopped writing for now; the same recording carries on when it resumes. */
  pausedAt: number | null;
  /** All the time spent paused, kept out of how long it ran. */
  pausedMs: number;
  /** The countdown left when it paused, so a pause does not eat into it. */
  left: number | null;
  endedAt: number | null;
  outcome: Outcome | null;
  busy: boolean;
  problem: string | null;
};

/** A recording just asked for: no id from the server yet, no picture, no cameras. */
export const fresh = (key: number, unit: { id: string; name: string }): Rec => ({
  key,
  id: null,
  unitId: unit.id,
  unitName: unit.name,
  startedAt: Date.now(),
  liveAt: null,
  channels: [],
  names: {},
  until: null,
  timed: true,
  pausedAt: null,
  pausedMs: 0,
  left: null,
  endedAt: null,
  outcome: null,
  busy: false,
  problem: null,
});
