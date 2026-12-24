// Where this person's alarms reach them. Unlike the look next door there is no browser copy: the
// server reads these to decide who gets a letter, so what it holds is the only answer, and until
// `me` has arrived this console shows nobody anything.

import type { Heard, Mute, Notifying } from '@routly/contract';
import { hears, PLAIN_NOTIFYING } from '@routly/contract/plain';
import { useSyncExternalStore } from 'react';
import { api } from '@/api';
import { SETTLE_MS } from './settle';

export type { Mute, Notifying };

let want: Notifying = PLAIN_NOTIFYING;
/// What the server is known to hold. `undefined` is nobody signed in, so there is nothing to write
/// to and no request to make.
let kept: Notifying | null | undefined;
let later: ReturnType<typeof setTimeout> | undefined;

const watching = new Set<() => void>();

function send() {
  const sending = want;
  api.put('/auth/notifying', sending).then(
    () => {
      kept = sending;
    },
    () => {},
  );
}

export function setNotifying(change: Partial<Notifying>) {
  want = { ...want, ...change };
  for (const tell of watching) tell();
  if (kept === undefined) return;
  clearTimeout(later);
  later = setTimeout(send, SETTLE_MS);
}

/**
 * A change shown only once the server holds it, for a dialog that waits for the answer. Afterwards
 * the whole row goes once more, because a switch pressed meanwhile was sent without this change.
 */
export async function saveNotifying(change: Partial<Notifying>): Promise<void> {
  await api.put('/auth/notifying', { ...want, ...change });
  // Signed out while it was on the way: the next person's row is not this one.
  if (kept !== undefined) setNotifying(change);
}

/// From `me`. A null row is somebody who never opened the screen: the plain set is what the
/// install already behaves as, so it is shown rather than written.
export function adoptNotifying(saved: Notifying | null) {
  kept = saved;
  want = saved ?? PLAIN_NOTIFYING;
  for (const tell of watching) tell();
}

export function forgetNotifyingRow() {
  clearTimeout(later);
  kept = undefined;
  want = PLAIN_NOTIFYING;
  for (const tell of watching) tell();
}

export function useNotifying(): Notifying {
  return useSyncExternalStore(
    (tell) => {
      watching.add(tell);
      return () => watching.delete(tell);
    },
    () => want,
  );
}

/// Whether this browser will show a notification at all. `unsupported` is a browser without the
/// API, which the screen shows as nothing to ask for. Kept here rather than read at render time so
/// the answer to the browser's own prompt redraws the screen.
let permission: NotificationPermission | 'unsupported' =
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;

const permissionWatching = new Set<() => void>();

export const notifyPermission = () => permission;

/// The permission as a snapshot of its own: it changes without `want` changing, so subscribers to
/// `useNotifying` would see the same snapshot and not redraw.
export function useNotifyPermission(): NotificationPermission | 'unsupported' {
  return useSyncExternalStore(
    (tell) => {
      permissionWatching.add(tell);
      return () => permissionWatching.delete(tell);
    },
    () => permission,
  );
}

/** The browser's own prompt. It can only be asked from a click, which is why this is not automatic. */
export async function askToNotify(): Promise<void> {
  if (permission === 'unsupported') return;
  permission = await Notification.requestPermission();
  for (const tell of permissionWatching) tell();
}

/// Whether this alarm is one this person asked to hear about. An alert decided it was a card;
/// this is the narrowing on top of that, the same the server applies to a letter.
export const wantsToHear = (alarm: Heard): boolean => hears(want, alarm, new Date());

/// A mute is the same thing however it was asked for, so asking twice keeps one.
const sameMute = (a: Mute, b: Mute) => a.unitId === b.unitId && a.type === b.type;

export function addMute(mute: Mute) {
  setNotifying({ mutes: [...want.mutes.filter((one) => !sameMute(one, mute)), mute] });
}

export function dropMute(mute: Mute) {
  setNotifying({ mutes: want.mutes.filter((one) => !sameMute(one, mute)) });
}
