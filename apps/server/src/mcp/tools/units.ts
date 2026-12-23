import { limits } from '../../config/limits.js';
import { type ReportSpec, runSpec } from '../../domain/dashboards/index.js';
import {
  listUnitGroups,
  listUnits,
  nearestUnits,
  readDeviceLog,
  unitAnswer,
  usageByDay,
} from '../../domain/fleet/index.js';
import { tripsOfDay, tripThread } from '../../domain/ingest/index.js';
import { installZone, readSettings } from '../../domain/settings/index.js';
import { dayIn, shiftDay } from '../../reports/day.js';
import { noUnit } from '../common.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { fail, ok, page, window } from '../wire.js';
import { schemas } from './schemas.js';

/// The days a window covers: `to` defaults to today in the install's zone, and `from` to the first
/// day the install keeps, so a window nobody gave leaves no stored day out. A retention that reads
/// as nothing keeps everything, and the window then reaches as far as a report may.
async function spanOf(from?: string, to?: string): Promise<{ from: string; to: string }> {
  const settings = await readSettings();
  const end = to ?? dayIn(Date.now(), settings.timezone);
  const kept = settings.retentionDays >= 1 ? settings.retentionDays : limits.reports.mostDays;
  return { from: from ?? shiftDay(end, -(kept - 1)), to: end };
}

export const UNIT_READS: Record<string, ToolShape> = {
  list_units: {
    title: 'List the units',
    input: schemas.list_units,
    annotations: READ,
    run: async (input) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const status = input.status as string | undefined;
      const all = (await listUnits(await installZone())).filter(
        (unit) => !status || unit.status === status,
      );
      const rows = all
        .slice(offset, offset + limit)
        .map((unit) => pick(unitAnswer(unit), input.fields as string[]));
      const moving = all.filter((unit) => unit.status === 'moving').length;
      const offline = all.filter((unit) => unit.status === 'offline').length;
      return ok(
        `${all.length} unit${all.length === 1 ? '' : 's'}: ${moving} moving, ${offline} off the air.`,
        page(rows, all.length, offset),
      );
    },
  },

  list_unit_groups: {
    title: 'List the unit groups',
    input: schemas.list_unit_groups,
    annotations: READ,
    run: async (input) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const all = await listUnitGroups();
      const rows = all
        .slice(offset, offset + limit)
        .map((group) => pick(group, input.fields as string[]));
      return ok(
        `${all.length} unit group${all.length === 1 ? '' : 's'}. A unit may be in several.`,
        page(rows, all.length, offset),
      );
    },
  },

  get_idling: {
    title: 'Where the fleet idles',
    input: schemas.get_idling,
    annotations: READ,
    run: async (input) => {
      const { from, to } = await spanOf(
        input.from as string | undefined,
        input.to as string | undefined,
      );
      const unit = input.unit as string | undefined;
      const { offset, limit } = window(
        input.cursor as string | undefined,
        input.limit as number | undefined,
      );
      const spec: ReportSpec = {
        source: 'trips',
        window: { from, to },
        filter: [
          { field: 'kind', op: '=', value: 'idle' },
          ...(unit ? [{ field: 'unitId', op: '=' as const, value: unit }] : []),
        ],
        groupBy: ['unit'],
        metrics: [
          { field: 'durationMin', agg: 'sum', as: 'idleMin', label: 'Idling', align: 'right' },
          { field: 'began', agg: 'count', as: 'spans', label: 'Spans', align: 'right' },
          {
            field: 'durationMin',
            agg: 'max',
            as: 'longestMin',
            label: 'Longest',
            align: 'right',
          },
        ],
        columns: ['unit', 'idleMin', 'spans', 'longestMin'],
        sort: [{ by: 'idleMin', dir: 'desc' }],
      };
      /// One row per unit, so the fleet itself bounds this and the page is cut here rather than in
      /// the query: the count then tells a caller how much of the fleet is still ahead of it.
      const result = await runSpec(spec, await installZone());
      const count = result.rows.length;
      const rows = result.rows
        .slice(offset, offset + limit)
        .map((row) => pick(row, input.fields as string[]));
      return ok(`${count} unit${count === 1 ? '' : 's'} idled between ${from} and ${to}.`, {
        ...page(rows, count, offset),
        columns: result.columns,
      });
    },
  },

  find_nearest_units: {
    title: 'Find the nearest units',
    input: schemas.find_nearest_units,
    annotations: READ,
    run: async (input) => {
      const lat = input.lat as number;
      const lon = input.lon as number;
      const within = input.within as number | undefined;
      const { offset, limit } = window(
        input.cursor as string | undefined,
        input.limit as number | undefined,
      );
      const near = await nearestUnits(lat, lon, within);
      return ok(
        `${near.length} unit${near.length === 1 ? '' : 's'} near ${lat}, ${lon}, nearest first.`,
        page(
          near.slice(offset, offset + limit).map((row) => pick(row, input.fields as string[])),
          near.length,
          offset,
        ),
      );
    },
  },

  get_unit: {
    title: 'Read one unit',
    input: schemas.get_unit,
    annotations: READ,
    run: async (input) => {
      const id = String(input.unitId ?? '');
      const unit = (await listUnits(await installZone(), [id]))[0];
      if (!unit) {
        return noUnit(id);
      }
      return ok(
        `${unit.name}${unit.plate ? ` (${unit.plate})` : ''}, ${unit.cameraChannels === null ? 'no camera' : `${unit.cameraChannels} channel${unit.cameraChannels === 1 ? '' : 's'}`}.`,
        {
          unit: unitAnswer(unit),
          dataByDay: await usageByDay(unit.ident),
        },
      );
    },
  },

  list_trips: {
    title: "A unit's day",
    input: schemas.list_trips,
    annotations: READ,
    run: async (input) => {
      const id = String(input.unitId ?? '');
      const zone = await installZone();
      const day = (input.day as string | undefined) ?? dayIn(Date.now(), zone);
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      // A key never holds drivers.read, so an agent reads every trip with nobody at the wheel.
      const trips = await tripsOfDay(id, day, zone, { withDrivers: false });
      if (trips === null) {
        return noUnit(id);
      }
      return ok(
        `${trips.length} trip${trips.length === 1 ? '' : 's'} on ${day}.`,
        page(
          trips.slice(offset, offset + limit).map((trip) => pick(trip, input.fields as string[])),
          trips.length,
          offset,
        ),
      );
    },
  },

  get_trip_thread: {
    title: 'Read one trip',
    input: schemas.get_trip_thread,
    annotations: READ,
    run: async (input) => {
      const id = String(input.unitId ?? '');
      const begin = new Date(String(input.begin ?? ''));
      const found = Number.isNaN(begin.getTime()) ? null : await tripThread(id, begin);
      if (!found) {
        return fail(
          'not_found',
          `no trip of unit ${id} begins at ${String(input.begin ?? '')}`,
          'Take `unitId` from `list_units` and `begin` from the trip as `list_trips` answers it.',
        );
      }
      const n = found.events.length;
      const notes = found.thread.filter((line) => line.kind === 'comment').length;
      return ok(
        `Trip ${found.trip.begin} to ${found.trip.end}: ${found.trip.purpose ?? 'no purpose set'}, ${notes} note${notes === 1 ? '' : 's'}, ${n} card${n === 1 ? '' : 's'}.`,
        found,
      );
    },
  },

  read_device_log: {
    title: "Read a camera's device log",
    input: schemas.read_device_log,
    annotations: READ,
    run: async (input) => {
      const id = String(input.unitId ?? '');
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const at = (raw: unknown) => (typeof raw === 'string' ? new Date(raw) : undefined);
      const from = at(input.from);
      const to = at(input.to);
      if ([from, to].some((d) => d && Number.isNaN(d.getTime())))
        return fail(
          'bad_request',
          'from and to are ISO timestamps',
          'Send `2026-01-02T00:00:00Z`, or leave both out for the whole log.',
        );
      const found = await readDeviceLog(id, { from, to, offset, limit });
      if (!found) return noUnit(id);
      return ok(
        `${found.total} log line${found.total === 1 ? '' : 's'}, newest first.`,
        page(
          found.rows.map((row) => pick(row, input.fields as string[])),
          found.total,
          offset,
        ),
      );
    },
  },
};
