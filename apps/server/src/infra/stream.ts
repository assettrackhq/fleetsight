// Where the console hears about a thing the moment it happens, instead of asking again every few
// seconds. One process holds one set of open streams, so a hub in memory is the whole of it: a bus
// is what a second process would need, and this install has none.
//
// What travels is a signal, not a copy: every screen already knows how to read what it shows, so a
// shout says "look again" and the screen asks. An alarm is the exception and carries the few words
// a notification is written from, because there is nobody to ask while the console is in another
// tab. A shout belongs to the organisation it was published for and reaches only its listeners.

import type { Shout } from '@fleetsight/contract';
import { limits } from '../config/limits.js';
import { currentOrg } from '../db/org.js';

type Listener = (shout: Shout, org: string) => void;

/// `org` null is the install's own listener, which hears every organisation.
const listeners = new Map<Listener, string | null>();

/// One coalescing window per organisation, so one fleet's busy camera neither delays nor uses up
/// another's alarms. `held` are the signals waiting out the window; an alarm is never in there, it
/// is counted instead, so the count is what the next alarm is measured against.
interface Window {
  held: Set<'events' | 'units'>;
  timer: NodeJS.Timeout | null;
  alarms: number;
  openedAt: number;
}
const windows = new Map<string, Window>();

function tell(org: string, shout: Shout): void {
  for (const [listener, hears] of listeners) {
    if (hears !== null && hears !== org) continue;
    try {
      listener(shout, org);
    } catch {
      /// A stream that cannot be written to is one the client has gone from; its own close removes
      /// it from the set, and a throw here must not stop the others being told.
    }
  }
}

function flush(org: string): void {
  const due = windows.get(org)?.held ?? new Set();
  windows.delete(org);
  for (const kind of due) tell(org, { kind });
}

function windowOf(org: string, now: number): Window {
  let open = windows.get(org);
  if (!open) {
    open = { held: new Set(), timer: null, alarms: 0, openedAt: now };
    windows.set(org, open);
  }
  if (!open.timer) {
    open.openedAt = now;
    open.timer = setTimeout(() => flush(org), limits.stream.coalesce);
    open.timer.unref();
  }
  return open;
}

/**
 * Says a thing happened in the caller's organisation. Returns at once: nothing here waits on a
 * client, and a caller in the middle of writing to the database must not be slowed by one that
 * reads slowly.
 */
export function publish(shout: Shout): void {
  if (listeners.size === 0) return;
  const org = currentOrg();
  const now = Date.now();
  const open = windowOf(org, now);
  if (shout.kind !== 'alarm') {
    open.held.add(shout.kind);
    return;
  }
  /// Cards changed whenever an alarm did, and a screen showing them wants to know even where the
  /// alarm itself is dropped below.
  open.held.add('events');
  if (now - open.openedAt > limits.stream.coalesce) open.alarms = 0;
  open.alarms += 1;
  if (open.alarms <= limits.stream.mostAlarms) tell(org, shout);
}

/// How many streams each person is holding. Counted here and not in the route, since this is
/// where a slot is taken and given back.
const streamsOf = new Map<string, number>();

/**
 * Adds a listener, or null when there is no slot left. `reader` is the organisation a stream reads
 * and the person holding it; the per-person ceiling is what stops one scripted browser from using up
 * the install's. No reader is the install's own listener, which answers to the install ceiling
 * alone and hears every organisation.
 */
export function subscribe(
  listener: Listener,
  reader: { org: string; person: string | null } | null = null,
): (() => void) | null {
  if (listeners.size >= limits.stream.mostListeners) return null;
  const who = reader?.person ?? null;
  const mine = who === null ? 0 : (streamsOf.get(who) ?? 0);
  if (who !== null && mine >= limits.stream.mostPerPerson) return null;
  if (who !== null) streamsOf.set(who, mine + 1);
  listeners.set(listener, reader?.org ?? null);
  /// A stream gives its slot back on abort and again when its loop ends; only the first counts.
  let given = false;
  return () => {
    if (given) return;
    given = true;
    listeners.delete(listener);
    if (who === null) return;
    const left = (streamsOf.get(who) ?? 1) - 1;
    if (left > 0) streamsOf.set(who, left);
    else streamsOf.delete(who);
  };
}
