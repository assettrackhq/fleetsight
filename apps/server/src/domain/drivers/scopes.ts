import { can, type Role } from '@routly/contract';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { driver, driverAssignment, driverGroup, driverGroupMember } from '../../db/schema.js';
import { driversAt } from './assignments.js';

export type DriverScope = { driverIds?: string[]; driverGroupIds?: string[] };
export type DriverSpan = {
  driverId: string;
  driverName: string;
  from: number;
  to: number;
  groupIds: string[];
  groupNames: Record<string, string>;
};
export type DriverSelection = Map<string, Set<string>>;

/** Directly chosen drivers are independent of their memberships; groups are a union with them. */
export function selectionMatches(
  span: { driverId: string; groupIds: string[] },
  selected: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  const memberships = selected.get(span.driverId);
  return (
    memberships?.has('*') === true ||
    (memberships !== undefined && span.groupIds.some((id) => memberships.has(id)))
  );
}

export const requireDriverPermission = (
  value: DriverScope,
  role?: Role,
): { error: string; forbidden: true } | null =>
  (value.driverIds?.length || value.driverGroupIds?.length) &&
  (role === undefined || !can(role, 'drivers.read'))
    ? { error: 'Driver selection also needs drivers.read.', forbidden: true }
    : null;

const liveDriver = and(eq(driver.status, 'active'), isNull(driver.erasedAt));

/** Today's live roster. RLS supplies the organisation boundary; dormant references widen nothing. */
export async function currentDriverScope(value: DriverScope = {}): Promise<DriverSelection> {
  const selected: DriverSelection = new Map();
  const ids = [...new Set(value.driverIds ?? [])];
  const groupIds = [...new Set(value.driverGroupIds ?? [])];
  if (ids.length > 0) {
    const rows = await db
      .select({ id: driver.id })
      .from(driver)
      .where(and(inArray(driver.id, ids), liveDriver));
    for (const row of rows) selected.set(row.id, new Set(['*']));
  }
  if (groupIds.length > 0) {
    const rows = await db
      .select({ driverId: driverGroupMember.driverId, groupId: driverGroupMember.groupId })
      .from(driverGroupMember)
      .innerJoin(driverGroup, eq(driverGroup.id, driverGroupMember.groupId))
      .innerJoin(driver, eq(driver.id, driverGroupMember.driverId))
      .where(
        and(
          inArray(driverGroupMember.groupId, groupIds),
          isNull(driverGroup.deletedAt),
          liveDriver,
        ),
      )
      .orderBy(driverGroupMember.driverId, driverGroupMember.groupId);
    for (const row of rows) {
      const groups = selected.get(row.driverId) ?? new Set<string>();
      groups.add(row.groupId);
      selected.set(row.driverId, groups);
    }
  }
  return selected;
}

/**
 * Attribution follows `driversAt`, including its source precedence. Assignment boundaries cut the
 * requested period into spans; only the strongest assignment at the start of each span answers.
 * Left and erased people cease to match, including for a historical run. Membership stays current.
 */
export async function temporalDrivers(
  vehicleId: string,
  start: number,
  end: number,
): Promise<DriverSpan[]> {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
  const point = start === end;
  const rows = await db
    .select({
      driverId: driverAssignment.driverId,
      beganAt: driverAssignment.beganAt,
      endedAt: driverAssignment.endedAt,
    })
    .from(driverAssignment)
    .where(eq(driverAssignment.vehicleId, vehicleId));
  const cuts = new Set<number>([start, end]);
  for (const assignment of rows) {
    const began = assignment.beganAt.getTime();
    const ended = assignment.endedAt?.getTime();
    if (began >= start && began <= end) cuts.add(began);
    if (ended !== undefined && ended >= start && ended <= end) cuts.add(ended);
  }
  const times = point
    ? [start]
    : [...cuts].filter((at) => at >= start && at < end).sort((a, b) => a - b);
  const attributed = await driversAt(
    vehicleId,
    times.map((at) => new Date(at)),
  );
  const live = await db.select({ id: driver.id, name: driver.name }).from(driver).where(liveDriver);
  const names = new Map(live.map((one) => [one.id, one.name]));
  const driverIds = [...attributed.values()].map((one) => one.id).filter((id) => names.has(id));
  const members =
    driverIds.length === 0
      ? []
      : await db
          .select({
            driverId: driverGroupMember.driverId,
            groupId: driverGroupMember.groupId,
            name: driverGroup.name,
          })
          .from(driverGroupMember)
          .innerJoin(driverGroup, eq(driverGroup.id, driverGroupMember.groupId))
          .innerJoin(driver, eq(driver.id, driverGroupMember.driverId))
          .where(
            and(
              inArray(driverGroupMember.driverId, driverIds),
              isNull(driverGroup.deletedAt),
              liveDriver,
            ),
          )
          .orderBy(driverGroup.name, driverGroup.id);
  const groups = new Map<string, Set<string>>();
  const groupNames: Record<string, string> = {};
  for (const member of members) {
    groups.set(member.driverId, new Set([...(groups.get(member.driverId) ?? []), member.groupId]));
    groupNames[member.groupId] = member.name;
  }
  const spans: DriverSpan[] = [];
  for (const [_index, from] of times.entries()) {
    const to = point ? start : ([...cuts].sort((a, b) => a - b).find((at) => at > from) ?? end);
    const picked = attributed.get(new Date(from).toISOString());
    if (!picked || !names.has(picked.id)) continue;
    const previous = spans.at(-1);
    if (previous?.driverId === picked.id && previous.to === from) {
      previous.to = to;
      continue;
    }
    spans.push({
      driverId: picked.id,
      driverName: names.get(picked.id) ?? picked.name,
      from,
      to,
      groupIds: [...(groups.get(picked.id) ?? [])],
      groupNames,
    });
  }
  return spans;
}
