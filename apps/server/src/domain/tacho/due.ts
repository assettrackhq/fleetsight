// When each tracked unit and driver card is next due. Read from the rows alone, never from a file,
// so the daily sweep opens nothing.
import {
  TACHO_DUE_DAYS,
  TACHO_DUE_STATES,
  TACHO_SUBJECTS,
  type TachoDue,
  type TachoSubject,
} from '@fleetsight-core/contract';
import { and, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import {
  driver,
  driverIdent,
  tachoFile,
  tachoLock,
  tachoReminder,
  tachoUnit,
  vehicle,
} from '../../db/schema.js';
import { dayIn, shiftDay } from '../../reports/day.js';
import { installZone } from '../settings/index.js';

/** Today in the install's zone: a download made late in the evening belongs to that day. */
export const todayOf = async (now: Date) => dayIn(now.getTime(), await installZone());

type Covering = {
  firstDay: string | null;
  lastDay: string | null;
  completeness: 'full' | 'partial';
};

/**
 * The last day the counted downloads cover, or null when none counts (581/2010 Art. 1). A full
 * download counts; a partial one counts when it starts no later than the day after what is covered
 * already, so partials that chain from the tracking start count and one that leaves a gap does not.
 * A file that ends before what is covered moves nothing, however late it arrived, and one that ends
 * before the tracking start covers none of the span this counts.
 */
export function coveredThrough(trackedFrom: string, files: Covering[]): string | null {
  let covered = shiftDay(trackedFrom, -1);
  let counted = false;
  const ordered = files
    .filter((f): f is Covering & { firstDay: string; lastDay: string } =>
      Boolean(f.firstDay && f.lastDay),
    )
    .sort((a, b) => a.firstDay.localeCompare(b.firstDay));
  for (const file of ordered) {
    if (file.lastDay < trackedFrom) continue;
    if (file.completeness === 'partial' && file.firstDay > shiftDay(covered, 1)) continue;
    counted = true;
    if (file.lastDay > covered) covered = file.lastDay;
  }
  return counted ? covered : null;
}

export function stateOf(dueOn: string, today: string, warnDays: number): TachoDue['state'] {
  if (today > dueOn) return 'overdue';
  return shiftDay(today, warnDays) >= dueOn ? 'soon' : 'ok';
}

export type Subject = {
  subject: TachoSubject;
  id: string;
  name: string;
  trackedFrom: string;
  cardExpiresOn: string | null;
};

export async function subjects(): Promise<Subject[]> {
  const [units, cards] = await Promise.all([
    db
      .select({ id: tachoUnit.vehicleId, name: vehicle.name, trackedFrom: tachoUnit.trackedFrom })
      .from(tachoUnit)
      .innerJoin(vehicle, eq(vehicle.id, tachoUnit.vehicleId)),
    db
      .select({
        id: driver.id,
        name: driver.name,
        trackingSince: driver.trackingSince,
        validFrom: driverIdent.validFrom,
        expiresOn: driverIdent.expiresOn,
      })
      .from(driverIdent)
      .innerJoin(driver, eq(driver.id, driverIdent.driverId))
      .where(
        and(
          eq(driverIdent.kind, 'tacho_card'),
          isNull(driverIdent.validTo),
          eq(driver.status, 'active'),
          isNull(driver.erasedAt),
        ),
      ),
  ]);
  /// A driver holding two current cards is one subject, on the card given last.
  const drivers = new Map<string, (typeof cards)[number]>();
  for (const card of cards) {
    const seen = drivers.get(card.id);
    if (!seen || card.validFrom > seen.validFrom) drivers.set(card.id, card);
  }
  return [
    ...units.map((u) => ({ subject: 'vehicle' as const, ...u, cardExpiresOn: null })),
    ...[...drivers.values()].map((d) => ({
      subject: 'driver' as const,
      id: d.id,
      name: d.name,
      trackedFrom: d.trackingSince ?? d.validFrom.toISOString().slice(0, 10),
      cardExpiresOn: d.expiresOn,
    })),
  ];
}

const push = <V>(map: Map<string, V[]>, key: string, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/**
 * Every tracked subject's due date, the soonest first.
 * note: reads every counted file and lock of the organisation per call, fine to about a thousand
 * units and drivers; a covered-through column kept on the unit and the ident is the upgrade path.
 */
export async function dueList(today: string): Promise<TachoDue[]> {
  const warnDays = limits.tacho.dueWarnDays;
  const [all, files, locks, cards] = await Promise.all([
    subjects(),
    db
      .select({
        vehicleId: tachoFile.vehicleId,
        driverId: tachoFile.driverId,
        firstDay: tachoFile.firstDay,
        lastDay: tachoFile.lastDay,
        completeness: tachoFile.completeness,
        cardExpiresOn: tachoFile.cardExpiresOn,
        receivedAt: tachoFile.receivedAt,
      })
      .from(tachoFile)
      .where(
        and(
          inArray(tachoFile.completeness, ['full', 'partial']),
          or(isNotNull(tachoFile.vehicleId), isNotNull(tachoFile.driverId)),
        ),
      ),
    db.select().from(tachoLock),
    db
      .selectDistinct({ card: tachoFile.downloadedBy })
      .from(tachoFile)
      .where(isNotNull(tachoFile.downloadedBy)),
  ]);
  const bySubject = new Map<string, typeof files>();
  for (const file of files) {
    if (file.vehicleId) push(bySubject, `vehicle:${file.vehicleId}`, file);
    if (file.driverId) push(bySubject, `driver:${file.driverId}`, file);
  }
  const locksOf = new Map<string, typeof locks>();
  for (const lock of locks) push(locksOf, lock.vehicleId, lock);
  /// The cards this fleet downloads with are its own; with none known, no lock can be called foreign.
  const ours = new Set(cards.map((c) => c.card));
  const due = all.map((s): TachoDue => {
    const own = (bySubject.get(`${s.subject}:${s.id}`) ?? []) as (Covering & {
      cardExpiresOn: string | null;
      receivedAt: Date;
    })[];
    const covered = coveredThrough(s.trackedFrom, own);
    const dueOn = shiftDay(covered ?? s.trackedFrom, TACHO_DUE_DAYS[s.subject]);
    const latest = own
      .filter((f) => f.cardExpiresOn)
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())[0];
    const cardExpiresOn =
      s.subject === 'driver' ? (s.cardExpiresOn ?? latest?.cardExpiresOn ?? null) : null;
    const gaps =
      s.subject === 'vehicle' && ours.size > 0
        ? (locksOf.get(s.id) ?? []).filter(
            (l) =>
              l.companyCard !== null &&
              !ours.has(l.companyCard) &&
              (!l.lockOut || l.lockOut.toISOString().slice(0, 10) >= s.trackedFrom),
          )
        : [];
    return {
      subject: s.subject,
      id: s.id,
      name: s.name,
      trackedFrom: s.trackedFrom,
      coveredThrough: covered,
      dueOn,
      state: stateOf(dueOn, today, warnDays),
      cardExpiresOn,
      cardExpired: cardExpiresOn !== null && cardExpiresOn < today,
      lockGaps: gaps.map((l) => ({
        lockIn: l.lockIn?.toISOString() ?? null,
        lockOut: l.lockOut?.toISOString() ?? null,
        companyName: l.companyName,
      })),
    };
  });
  return due.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name));
}

/** The list as a route asks for it; a filter outside the enums is refused, never ignored. */
export async function dueFor(
  query: { subject?: string; state?: string },
  now = new Date(),
): Promise<TachoDue[] | { error: string }> {
  if (query.subject && !(TACHO_SUBJECTS as readonly string[]).includes(query.subject))
    return { error: `subject is one of ${TACHO_SUBJECTS.join(', ')}` };
  if (query.state && !(TACHO_DUE_STATES as readonly string[]).includes(query.state))
    return { error: `state is one of ${TACHO_DUE_STATES.join(', ')}` };
  return (await dueList(await todayOf(now))).filter(
    (d) =>
      (!query.subject || d.subject === query.subject) && (!query.state || d.state === query.state),
  );
}

/** What is soon or overdue and has had no reminder for its due date yet. */
export async function unreminded(now = new Date()): Promise<TachoDue[]> {
  const due = (await dueList(await todayOf(now))).filter((d) => d.state !== 'ok');
  if (due.length === 0) return [];
  const sent = await db
    .select()
    .from(tachoReminder)
    .where(inArray(tachoReminder.dueOn, [...new Set(due.map((d) => d.dueOn))]));
  const done = new Set(sent.map((r) => `${r.subject}:${r.subjectId}:${r.dueOn}`));
  return due.filter((d) => !done.has(`${d.subject}:${d.id}:${d.dueOn}`));
}

export async function markReminded(due: TachoDue[]): Promise<void> {
  if (due.length === 0) return;
  await db
    .insert(tachoReminder)
    .values(due.map((d) => ({ subject: d.subject, subjectId: d.id, dueOn: d.dueOn })))
    .onConflictDoNothing();
}
