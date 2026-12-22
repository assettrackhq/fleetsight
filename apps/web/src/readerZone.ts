// The two zones a signed-in screen writes time in: the reader's, which the server works out and names
// on `me`, and the organization's, for what runs or is counted for everybody. Before a sign-in and on
// a public link there is no `me`, so both are the browser's and UTC.

import { isZone, type Me } from '@routly/contract';

/// Read once, when the page loads: a laptop that changes zone keeps one zone until a reload, rather
/// than asking for half a screen's days in each.
export const BROWSER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

let reader = BROWSER_ZONE;
let organization = 'UTC';

/** The reader's time zone by name, "Europe/Warsaw". */
export const timeZone = (): string => reader;

/** The zone alert schedules run in and tachograph days are counted in, `UTC` when never set. */
export const organizationZone = (): string => organization;

/**
 * From `me`, before any screen renders. A zone this browser does not know would throw in every
 * formatter, so the browser's own stands in for it, and UTC for the organization's.
 */
export function adoptZones(me: Pick<Me, 'readerTimezone' | 'organizationTimezone'>) {
  reader = isZone(me.readerTimezone) ? me.readerTimezone : BROWSER_ZONE;
  const set = me.organizationTimezone;
  organization = set && isZone(set) ? set : 'UTC';
}

/** Signing out or losing the session leaves nobody whose zones these are. */
export function forgetZones() {
  reader = BROWSER_ZONE;
  organization = 'UTC';
}
