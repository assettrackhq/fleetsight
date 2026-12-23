// The two zones a signed-in screen writes time in: the reader's, which the server works out and names
// on `me`, and the organization's, for what runs or is counted for everybody. Before a sign-in and on
// a public link there is no `me`, so both are the browser's and UTC.

import type { Me } from '@routly/contract';
import { isZone } from '@routly/contract/plain';

/// Read once, when the page loads: a laptop that changes zone keeps one zone until a reload, rather
/// than asking for half a screen's days in each.
export const BROWSER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

let reader = BROWSER_ZONE;
let organization = 'UTC';
let organizationKnown = true;
/// As the server names them, which is what it cuts days in, whether or not this browser knows them.
let readerName = BROWSER_ZONE;
let organizationName = 'UTC';

/** The reader's time zone by name, "Europe/Warsaw". */
export const timeZone = (): string => reader;

/** The zone alert schedules run in and tachograph days are counted in, `UTC` when never set. */
export const organizationZone = (): string => organization;

/** The zone the server cuts the reader's days in; `timeZone()` unless this browser does not know it. */
export const readerZoneName = (): string => readerName;

/** The zone the server counts the organization's days in, by the same rule. */
export const organizationZoneName = (): string => organizationName;

/** Whether this browser can cut the organization's days; false when it does not know the zone. */
export const knowsOrganizationZone = (): boolean => organizationKnown;

/**
 * From `me`, before any screen renders. A zone this browser does not know would throw in every
 * formatter, so the browser's own stands in for it, and UTC for the organization's.
 */
export function adoptZones(me: Pick<Me, 'readerTimezone' | 'organizationTimezone'>) {
  reader = isZone(me.readerTimezone) ? me.readerTimezone : BROWSER_ZONE;
  readerName = me.readerTimezone;
  const set = me.organizationTimezone;
  organizationName = set || 'UTC';
  organizationKnown = !set || isZone(set);
  organization = set && organizationKnown ? set : 'UTC';
}

/** Signing out or losing the session leaves nobody whose zones these are. */
export function forgetZones() {
  reader = BROWSER_ZONE;
  organization = 'UTC';
  organizationKnown = true;
  readerName = BROWSER_ZONE;
  organizationName = 'UTC';
}
