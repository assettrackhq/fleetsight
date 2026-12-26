// Units from a list, matched by ident. A dry run and the write go through the same plan, so what
// the preview promised is what the write does.
import {
  DEVICE_KINDS,
  deviceIdOf,
  deviceIdOfUnknownProtocol,
  isDeviceProtocol,
  type UnitImported,
  type UnitImportLine,
  type UnitImportRow,
} from '@routly/contract';
import { eq, sql } from 'drizzle-orm';
import { identLane, serially, unitLane } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { unitGroup, unitGroupMember, type Vehicle, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { lockLiveOrganization } from '../settings/index.js';
import { regroupZones } from '../zones/index.js';
import { endWithoutCameras } from './cameraStops.js';
import { COUNT_REFUSED, cameraCount } from './channels.js';
import { camerasAfter, camerasOfNew } from './rekey.js';
import { knockingIdents } from './unclaimed.js';
import { claimIdent, type NewUnit } from './vehicles.js';

type Fields = Pick<Vehicle, 'name' | 'plate' | 'model' | 'cameraChannels' | 'expectedProtocol'>;

type Plan = {
  line: UnitImportLine;
  /// The new unit's fields for an add, the changed ones for an update.
  fields: Partial<Fields>;
  /// The group by name as the list wrote it, when the unit is not in it yet.
  group: string | null;
};

/// What the route audits: one entry per unit the import added or changed.
export type ImportWrite = { unitId: string; detail: Record<string, unknown> };

const cell = (raw: unknown, most = limits.text.longestName) =>
  typeof raw === 'string' ? raw.trim().slice(0, most) : '';

/// Why a list is refused whole before any row is read, or null when its length is fine.
export const importRefusal = (count: number): string | null =>
  count >= 1 && count <= limits.units.importRows
    ? null
    : `send 1 to ${limits.units.importRows} rows, one per camera`;

/// `groups` maps each group's name in lower case to its id; `newGroups`, to the name as written.
type Planned = { plans: Plan[]; groups: Map<string, string>; newGroups: Map<string, string> };

/// What each row would do to the units and groups as they are now.
async function planned(rows: UnitImportRow[]): Promise<Planned> {
  const units = new Map((await db.select(columns(vehicle)).from(vehicle)).map((v) => [v.ident, v]));
  const knocking = new Set((await knockingIdents()).map((k) => k.ident));
  const groups = new Map(
    (await db.select(columns(unitGroup)).from(unitGroup)).map((g) => [g.name.toLowerCase(), g.id]),
  );
  const members = new Set(
    (await db.select(columns(unitGroupMember)).from(unitGroupMember)).map(
      (m) => `${m.groupId} ${m.unitId}`,
    ),
  );
  const newGroups = new Map<string, string>();
  const seen = new Map<string, number>();

  const plans = rows.map((row, i): Plan => {
    // Read for the row's protocol or its unambiguous form when it has none, as a unit added by
    // hand is: a padded JT/T 808 ID matches the gateway's. A row finds a unit stored under the
    // text as typed before the canonical form, and a row for an existing unit keeps its protocol.
    const protocol = isDeviceProtocol(row.protocol) ? row.protocol : null;
    const typed = cell(row.ident);
    const read = protocol ? deviceIdOf(protocol, typed) : deviceIdOfUnknownProtocol(typed);
    const ident = 'error' in read ? typed : read.ident;
    const unit = units.get(typed) ?? units.get(ident);
    const line: UnitImportLine = {
      ident,
      outcome: 'error',
      error: null,
      changes: [],
      unitId: unit?.id ?? null,
      knocking: knocking.has(ident) || Boolean(unit?.lastSeenAt),
    };
    const refuse = (error: string): Plan => ({
      line: { ...line, error, unitId: null },
      fields: {},
      group: null,
    });
    if (!ident) return refuse('no ident');
    if (row.protocol !== undefined && !protocol)
      return refuse(`protocol is one of ${Object.keys(DEVICE_KINDS).join(', ')}`);
    if ('error' in read) return refuse(read.error);
    const first = seen.get(ident);
    if (first !== undefined) return refuse(`the same ident as row ${first}`);
    seen.set(ident, i + 1);
    const count = row.cameraChannels === undefined ? undefined : cameraCount(row.cameraChannels);
    if (count === undefined && row.cameraChannels !== undefined) return refuse(COUNT_REFUSED);

    const given: Partial<Fields> = {};
    if (cell(row.name)) given.name = cell(row.name);
    if (cell(row.plate)) given.plate = cell(row.plate);
    if (cell(row.model)) given.model = cell(row.model);
    if (count !== undefined)
      given.cameraChannels = unit ? camerasAfter(unit, { cameraChannels: count }) : count;

    const groupName = cell(row.group);
    const known = groups.get(groupName.toLowerCase());
    const group =
      groupName && !(known && unit && members.has(`${known} ${unit.id}`)) ? groupName : null;
    if (group && !known && !newGroups.has(group.toLowerCase()))
      newGroups.set(group.toLowerCase(), group);

    if (!unit) {
      const fields: Fields = {
        name: given.name ?? given.plate ?? ident,
        plate: given.plate ?? '',
        model: given.model ?? '',
        cameraChannels: camerasOfNew(protocol, count),
        expectedProtocol: protocol,
      };
      return { line: { ...line, outcome: 'add' }, fields, group };
    }
    const fields = Object.fromEntries(
      Object.entries(given).filter(([key, value]) => unit[key as keyof Fields] !== value),
    ) as Partial<Fields>;
    const changes = [...Object.keys(fields), ...(group ? ['group'] : [])];
    return {
      line: { ...line, outcome: changes.length ? 'update' : 'same', changes },
      fields,
      group,
    };
  });

  return { plans, groups, newGroups };
}

/// The lanes of the units a plan changes, and of the idents it claims: an ingest of an unknown ident
/// holds that ident's lane.
const lanesOf = ({ plans }: Planned): string[] =>
  plans.flatMap(({ line }) => {
    if (line.outcome === 'add') return [identLane(line.ident)];
    return line.outcome === 'update' ? [unitLane(line.unitId as string)] : [];
  });

export async function importUnits(
  rows: UnitImportRow[],
  dryRun: boolean,
): Promise<{ answer: UnitImported; writes: ImportWrite[] }> {
  let plan = await planned(rows);
  let done: Written | undefined = dryRun ? { writes: [], moved: new Map() } : undefined;
  while (!done) {
    const lanes = lanesOf(plan);
    done = await serially(lanes, async () => {
      /// A unit may have been added, rekeyed or removed while the import waited, so the list is
      /// planned again; one that needs another lane asks again with it.
      plan = await planned(rows);
      return lanesOf(plan).every((lane) => lanes.includes(lane)) ? await write(plan) : undefined;
    });
  }
  for (const [groupId, unitIds] of done.moved) await regroupZones(groupId, unitIds);

  return {
    answer: {
      lines: plan.plans.map((p) => p.line),
      newGroups: [...plan.newGroups.values()],
      applied: !dryRun,
    },
    writes: done.writes,
  };
}

/// `moved` holds the units each group gained, so zones scoped to it recompute them once the import
/// commits.
type Written = { writes: ImportWrite[]; moved: Map<string, string[]> };

/// Writes the plan in one transaction, inside the lanes it needs.
async function write({ plans, groups, newGroups }: Planned): Promise<Written> {
  const writes: ImportWrite[] = [];
  const moved = new Map<string, string[]>();
  await db.transaction(async (tx) => {
    // A group has no unit claim to hold the organisation for it; keep deletion out until commit.
    if (!(await lockLiveOrganization(tx, 'key share'))) return;
    const groupIds = new Map(groups);
    /// In one order whatever the list's: two imports making the same groups would each wait for a
    /// name the other has inserted.
    for (const [key, name] of [...newGroups].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const made = (
        await tx
          .insert(unitGroup)
          .values({ id: newId(), name })
          .onConflictDoNothing()
          .returning({ id: unitGroup.id })
      )[0];
      // A group of that name appeared after the plan was read.
      const id =
        made?.id ??
        (
          await tx
            .select({ id: unitGroup.id })
            .from(unitGroup)
            .where(sql`lower(${unitGroup.name}) = ${name.toLowerCase()}`)
        )[0]!.id;
      groupIds.set(key, id);
    }
    for (const plan of plans) {
      const { line } = plan;
      if (line.outcome === 'error' || line.outcome === 'same') continue;
      if (line.outcome === 'add') {
        const claimed = await claimIdent(tx, {
          ...(plan.fields as Fields),
          ident: line.ident,
        } as NewUnit);
        if (!claimed) {
          line.outcome = 'error';
          line.error = 'another unit already has this ident';
          continue;
        }
        line.unitId = claimed.id;
      } else if (Object.keys(plan.fields).length) {
        await tx
          .update(vehicle)
          .set(plan.fields)
          .where(eq(vehicle.id, line.unitId as string));
        if (plan.fields.cameraChannels === null) await endWithoutCameras(tx, line.unitId as string);
      }
      const unitId = line.unitId as string;
      const groupId = plan.group ? groupIds.get(plan.group.toLowerCase()) : undefined;
      if (groupId) {
        const joined = await tx
          .insert(unitGroupMember)
          .values({ groupId, unitId })
          .onConflictDoNothing()
          .returning({ unitId: unitGroupMember.unitId });
        if (joined.length > 0) moved.set(groupId, [...(moved.get(groupId) ?? []), unitId]);
      }
      writes.push({
        unitId,
        detail:
          line.outcome === 'add'
            ? { unit: 'added', name: plan.fields.name, ident: line.ident, via: 'import' }
            : { unit: 'changed', ident: line.ident, changes: line.changes, via: 'import' },
      });
    }
  });
  return { writes, moved };
}
