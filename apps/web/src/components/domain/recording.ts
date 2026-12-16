// Live recordings, held by the app rather than a page, so one keeps going while you look elsewhere.
// One per unit at a time; a camera turned on while it runs joins it, the last one off ends it.
import { SECOND_MS } from '@fleetsight-core/contract';
import { useSyncExternalStore } from 'react';
import { ApiError, api, type Event, say, type Unit } from '@/api';
import { limits } from '@/app/limits';
import { channelName } from '@/domain/channels';
import { MINUTE_MS } from '@/domain/time';
import { m } from '@/paraglide/messages.js';
import { fresh, type Rec } from './recording-rec';

/** The gateway drops an idle session ~45 s after the last order (a camera stopped publishing at
 * 45.8 s); two orders inside that window keep the pictures coming, one arrives too late. */
export const KEEPALIVE_MS = 25 * SECOND_MS;
/** The terminal ignores the first order after a quiet spell; by the third it takes it. */
const START_TRIES = 3;
const START_AGAIN_MS = 2_500;
/** A recording left running stops by itself: a forgotten one would spend the camera's data all day. */
export const longestRecording = () => limits().recordingLongestMinutes * MINUTE_MS;
/** Less footage than this is thrown away on stop instead of offered for saving. */
const NOTHING_MS = SECOND_MS;
/** A recording not set to stay on stops this long after its first picture. */
export const AUTO_STOP_MS = MINUTE_MS;

export type { Outcome, Rec } from './recording-rec';

let recs: Rec[] = [];
let next = 1;
const listeners = new Set<() => void>();
const beats = new Map<string, number>();
const caps = new Map<number, number>();
/** What a recording asked to end before the server had named it still owes that server once the id arrives. */
const owed = new Map<number, 'stop' | 'discard'>();
/** Tiles on screen per stream: a stream someone is looking at stays open when its recording ends. */
const viewers = new Map<string, number>();
/** HD streams; a stream not listed is SD, the camera's light sub stream, which a view starts on. */
const hd = new Set<string>();
/** Cameras playing their card from a moment: asked for, or their playback ordered. An order for
 * live would end that playback, and the playback order itself arms the recording. */
const cards = new Map<string, 'asked' | 'playing'>();
export const fromCard = (unitId: string, channel: number, state: 'asked' | 'playing' | null) =>
  state ? cards.set(id(unitId, channel), state) : cards.delete(id(unitId, channel));
/** This camera is being written now, so its card playback is ordered with `record`. */
export const recorded = (unitId: string, channel: number) => {
  const rec = runningFor(unitId);
  return Boolean(rec?.channels.includes(channel) && rec.pausedAt === null);
};

const id = (unitId: string, channel: number) => `${unitId}/${channel}`;
function emit() {
  for (const fn of listeners) fn();
}
function set(key: number, patch: Partial<Rec>) {
  recs = recs.map((r) => (r.key === key ? { ...r, ...patch } : r));
  emit();
}
const find = (key: number) => recs.find((r) => r.key === key);

export function useRecordings(): Rec[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => recs,
  );
}

export const runningFor = (unitId: string) =>
  recs.find((r) => r.unitId === unitId && r.endedAt === null);

/** True while a recording keeps this stream open: a tile going away must leave it running. */
const isHeld = (unitId: string, channel: number) => beats.has(id(unitId, channel));

/** Whether this stream is asked for as SD: every order for it says so, keepalives included. */
export const isSd = (unitId: string, channel: number) => !hd.has(id(unitId, channel));

/** Change a stream's quality. The camera sends one stream per channel, so the old one is closed
 * first, its recording kept as a clip, and the new one asked for once the gateway has let it go;
 * a recording carries on in a second file. A card's playback is ordered again from `card.from`. */
export async function setQuality(
  unitId: string,
  channel: number,
  sd: boolean,
  card?: { was: string; from: string },
) {
  const k = id(unitId, channel);
  if (sd) hd.delete(k);
  else hd.add(k);
  // A card's stream has no beats to tell it is recorded; its restart arms the file again.
  const held = card ? recorded(unitId, channel) : beats.has(k);
  if (held) await api.post(`/live/${unitId}/record`, { channel, stop: true }).catch(() => {});
  await api.post(`/live/${unitId}`, { channel, stop: true, from: card?.was }).catch(() => {});
  // shortcut: a fixed wait for the gateway to drop the old connection; ask it instead if it ever says when.
  await new Promise((done) => window.setTimeout(done, SWITCH_WAIT_MS));
  await openStream(unitId, channel, card ? { from: card.from, record: held } : { record: held });
}
const SWITCH_WAIT_MS = 2 * SECOND_MS;

/**
 * Ask the camera to dial out. A terminal that did not answer (502) or has not dialled in yet (409)
 * is asked again at once: on a live camera the first order was refused and the fourth taken, and
 * waiting for the next keepalive instead leaves the tile reading Offline for a whole interval.
 */
export async function openStream(
  unitId: string,
  channel: number,
  body: { record?: boolean; from?: string } = {}, // `from`: the card from then, in the same playlist
): Promise<void> {
  for (let left = START_TRIES; ; left--) {
    try {
      await api.post(`/live/${unitId}`, { channel, sub: isSd(unitId, channel), ...body });
      return;
    } catch (why) {
      const status = why instanceof ApiError ? why.status : 0;
      if (left <= 1 || (status !== 502 && status !== 409)) throw why;
      await new Promise((done) => setTimeout(done, START_AGAIN_MS));
    }
  }
}

/** A tile showing this stream mounted (+1) or went away (-1). The stream stops once no view and no
 * recording holds it, so the same camera on the wall and on a card do not end each other's picture. */
export function viewing(unitId: string, channel: number, by: 1 | -1) {
  const k = id(unitId, channel);
  const left = Math.max(0, (viewers.get(k) ?? 0) + by);
  viewers.set(k, left);
  if (by < 0 && left === 0 && !isHeld(unitId, channel))
    void api.post(`/live/${unitId}`, { channel, stop: true }).catch(() => {});
}

/** Start recording these cameras of a unit. */
export function record(unit: Unit, channels: number[]) {
  if (runningFor(unit.id) || channels.length === 0) return;
  const key = next++;
  recs = [...recs, fresh(key, unit)];
  emit();
  void api
    .post<{ id: string }>(`/live/${unit.id}/recordings`, {})
    .then((made) => {
      set(key, { id: made.id });
      const due = owed.get(key);
      owed.delete(key);
      if (!due) return;
      void api
        .post(`/live/${unit.id}/recordings/${made.id}/stop`, {})
        .catch(() => say(m.parts_receipt_recording_not_stopped({ unit: unit.name })));
      if (due === 'discard')
        void api
          .post(`/live/${unit.id}/recordings/${made.id}/discard`, {})
          .catch(() => say(m.parts_receipt_recording_not_discarded({ unit: unit.name })));
    })
    .catch((why: Error) => {
      owed.delete(key);
      set(key, { problem: why.message });
    });
  caps.set(
    key,
    window.setTimeout(() => stop(key), longestRecording()),
  );
  for (const n of channels) addChannel(unit, n);
}

/** The first picture of a unit's running recording is on screen. */
export function footage(unitId: string) {
  const rec = runningFor(unitId);
  if (rec && rec.liveAt === null && rec.pausedAt === null) {
    set(rec.key, { liveAt: Date.now() });
    if (rec.timed) countdown(rec.key, Date.now() + AUTO_STOP_MS);
  }
}

const ends = new Map<number, number>();
function countdown(key: number, until: number) {
  window.clearTimeout(ends.get(key));
  set(key, { until });
  ends.set(
    key,
    window.setTimeout(() => stop(key), until - Date.now()),
  );
}

/** No countdown: it runs until stopped by hand or the cap. */
export function untime(key: number) {
  window.clearTimeout(ends.get(key));
  ends.delete(key);
  set(key, { timed: false, until: null });
}

/** One more minute on a running recording, never past the longest recording from its start. */
export function extend(key: number) {
  const rec = find(key);
  if (!rec?.until || rec.endedAt !== null || rec.liveAt === null || rec.pausedAt) return;
  countdown(key, Math.min(rec.until + AUTO_STOP_MS, rec.liveAt + longestRecording()));
}

/** A camera joins the unit's running recording. */
export function addChannel(unit: Unit, channel: number) {
  const rec = runningFor(unit.id);
  if (!rec || rec.channels.includes(channel)) return;
  set(rec.key, {
    channels: [...rec.channels, channel].sort((a, b) => a - b),
    names: { ...rec.names, [channel]: channelName(unit, channel) },
  });
  if (rec.pausedAt === null) arm(unit.id, channel);
  else resume(rec.key);
}

/** Start writing a channel: its stream asked for, the file opened, and kept alive. */
function arm(unitId: string, channel: number) {
  const k = id(unitId, channel);
  // A card not playing yet is armed by its own playback order; one playing is kept from now on.
  if (cards.has(k)) {
    if (cards.get(k) === 'playing')
      void api.post(`/live/${unitId}/record`, { channel }).catch(() => {});
    return;
  }
  // Not streaming yet: armed, the gateway starts the file on the camera's first frame.
  const streaming = (viewers.get(k) ?? 0) > 0;
  void openStream(unitId, channel, { record: !streaming })
    .then(() => api.post(`/live/${unitId}/record`, { channel }))
    .catch(() => {});
  beats.set(
    k,
    window.setInterval(() => void openStream(unitId, channel).catch(() => {}), KEEPALIVE_MS),
  );
}

/** Stop the cameras writing without ending the recording. Clips find their recording by time,
 * so the files written after it resumes join the same one. */
export function pause(key: number) {
  const rec = find(key);
  if (!rec || rec.endedAt !== null || rec.pausedAt !== null) return;
  for (const n of rec.channels) release(rec.unitId, n);
  window.clearTimeout(ends.get(key));
  ends.delete(key);
  set(key, { pausedAt: Date.now(), left: rec.until === null ? null : rec.until - Date.now() });
}

export function resume(key: number) {
  const rec = find(key);
  if (!rec || rec.endedAt !== null || rec.pausedAt === null) return;
  for (const n of rec.channels) arm(rec.unitId, n);
  set(key, { pausedAt: null, pausedMs: rec.pausedMs + (Date.now() - rec.pausedAt), left: null });
  if (rec.timed && rec.left !== null) countdown(key, Date.now() + rec.left);
}

/** How long it has written footage, pauses left out. */
export const ranFor = (rec: Rec, now: number) =>
  rec.liveAt === null ? 0 : (rec.pausedAt ?? rec.endedAt ?? now) - rec.liveAt - rec.pausedMs;

function release(unitId: string, channel: number) {
  const k = id(unitId, channel);
  window.clearInterval(beats.get(k));
  beats.delete(k);
  // Closing the file is what makes the gateway deliver it as the clip.
  void api.post(`/live/${unitId}/record`, { channel, stop: true }).catch(() => {});
  if ((viewers.get(k) ?? 0) === 0 && !cards.has(k))
    void api.post(`/live/${unitId}`, { channel, stop: true }).catch(() => {});
}

/** A camera leaves the recording; the last one leaving ends it. */
export function dropChannel(unitId: string, channel: number) {
  const rec = runningFor(unitId);
  if (!rec?.channels.includes(channel)) return;
  const channels = rec.channels.filter((n) => n !== channel);
  if (channels.length === 0) return stop(rec.key);
  release(unitId, channel);
  set(rec.key, { channels });
}

/** Stop every camera; the clips stay in the library unless asked otherwise. */
export function stop(key: number) {
  const rec = find(key);
  if (!rec || rec.endedAt !== null) return;
  for (const n of rec.channels) release(rec.unitId, n);
  window.clearTimeout(caps.get(key));
  caps.delete(key);
  window.clearTimeout(ends.get(key));
  ends.delete(key);
  const endedAt = Date.now();
  set(key, { endedAt });
  if (rec.id)
    void api
      .post(`/live/${rec.unitId}/recordings/${rec.id}/stop`, {})
      .catch(() => say(m.parts_receipt_recording_not_stopped({ unit: rec.unitName })));
  else if (!owed.has(key)) owed.set(key, 'stop');
  // No picture yet, or under a second of it, is nothing worth asking about.
  if (rec.liveAt === null || endedAt - rec.liveAt < NOTHING_MS) void decide(key, 'discard');
}

/** Save as event, keep in the library only, or throw away. Discard stops it first. */
export async function decide(key: number, what: 'event' | 'library' | 'discard') {
  stop(key);
  const rec = find(key);
  if (!rec?.id) {
    if (what === 'discard') owed.set(key, 'discard');
    return forget(key);
  }
  if (what === 'library') {
    set(key, { outcome: { at: 'library' } });
    window.setTimeout(() => forget(key), 5000);
    return;
  }
  set(key, { busy: true, problem: null });
  try {
    if (what === 'event') {
      const made = await api.post<Event>(`/live/${rec.unitId}/recordings/${rec.id}/event`, {});
      set(key, { busy: false, outcome: { at: 'event', eventId: made.id } });
    } else {
      await api.post(`/live/${rec.unitId}/recordings/${rec.id}/discard`, {});
      set(key, { busy: false, outcome: { at: 'discarded' } });
      window.setTimeout(() => forget(key), 5000);
    }
  } catch (why) {
    set(key, { busy: false, problem: (why as Error).message });
  }
}

export function forget(key: number) {
  recs = recs.filter((r) => r.key !== key);
  emit();
}

// Out of sight is paused: nobody is watching what it records. Closing the page ends the
// recording and keeps it, since nothing would be left to stop it; a beacon outlives the page.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    for (const r of recs) if (r.endedAt === null) pause(r.key);
  });
  window.addEventListener('pagehide', () => {
    for (const r of recs) {
      if (r.endedAt !== null) continue;
      const send = (path: string, body: object) =>
        navigator.sendBeacon(
          `/v1/live/${r.unitId}${path}`,
          new Blob([JSON.stringify(body)], { type: 'application/json' }),
        );
      for (const n of r.channels) send('/record', { channel: n, stop: true });
      if (r.id) send(`/recordings/${r.id}/stop`, {});
    }
  });
}
