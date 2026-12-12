import { limits } from '../../config/limits.js';
import { type ReportSpec, runSpec } from '../../domain/dashboards/index.js';
import {
  findUnit,
  listUnitGroups,
  listUnits,
  nearestUnits,
  readDeviceLog,
  unitAnswer,
  usageByDay,
  vehicleAnswer,
} from '../../domain/fleet/index.js';
import {
  latestReadings,
  SENSORS,
  sensorSeries,
  tripsOfDay,
  tripThread,
} from '../../domain/ingest/index.js';
import { installZone } from '../../domain/settings/index.js';
import { dayIn, shiftDay } from '../../reports/day.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { fail, ok, page, window } from '../wire.js';
import { schemas } from './schemas.js';

/// The days a tool means, in the install's zone: `to` is today when absent, `from` is `days` back from `to` otherwise.
export async function spanOf(
  from?: string,
  to?: string,
  days = 7,
): Promise<{ from: string; to: string }> {
  const end = to ?? dayIn(Date.now(), await installZone());
  const start = from ?? shiftDay(end, -(days - 1));
  return { from: start, to: end };
}

export const UNIT_READS: Record<string, ToolShape> = {
  list_units: {
    title: 'List the units',
    input: schemas.list_units,
    annotations: READ,
    run: async (input) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const status = input.status as string | undefined;
      const all = (await listUnits()).filter((unit) => !status || unit.status === status);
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
      const result = await runSpec(spec);
      const count = result.rows.length;
      return ok(`${count} unit${count === 1 ? '' : 's'} idled between ${from} and ${to}.`, {
        ...page(result.rows.slice(offset, offset + limit), count, offset),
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
      const within = input.withinKm as number | undefined;
      const { offset, limit } = window(
        input.cursor as string | undefined,
        input.limit as number | undefined,
      );
      const near = await nearestUnits(lat, lon, within);
      return ok(
        `${near.length} unit${near.length === 1 ? '' : 's'} near ${lat}, ${lon}, nearest first.`,
        page(near.slice(offset, offset + limit), near.length, offset),
      );
    },
  },

  get_unit: {
    title: 'Read one unit',
    input: schemas.get_unit,
    annotations: READ,
    run: async (input) => {
      const id = String(input.unitId ?? '');
      const unit = await findUnit(id);
      if (!unit) {
        return fail(
          'not_found',
          `no unit with id ${id}`,
          'Unit ids come from `list_units`, never from a name or a plate.',
        );
      }
      return ok(
        `${unit.name}${unit.plate ? ` (${unit.plate})` : ''}, ${unit.cameraChannels} channel${unit.cameraChannels === 1 ? '' : 's'}.`,
        {
          unit: vehicleAnswer(unit),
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
      const day = (input.day as string | undefined) ?? dayIn(Date.now(), await installZone());
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const trips = await tripsOfDay(id, day);
      if (trips === null) {
        return fail(
          'not_found',
          `no unit with id ${id}`,
          'Unit ids come from `list_units`, never from a name or a plate.',
        );
      }
      return ok(
        `${trips.length} trip${trips.length === 1 ? '' : 's'} on ${day}.`,
        page(trips.slice(offset, offset + limit), trips.length, offset),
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

  read_sensors: {
    title: 'Read a unit\u2019s sensors',
    input: schemas.read_sensors,
    annotations: READ,
    run: async (input) => {
      const id = String(input.unitId ?? '');
      const rawFrom = input.from as string | undefined;
      if (rawFrom === undefined) {
        const last = await latestReadings(id);
        if (last === null) {
          return fail(
            'not_found',
            `no unit with id ${id}`,
            'Unit ids come from `list_units`, never from a name or a plate.',
          );
        }
        return ok(
          last.length === 0
            ? 'No valid fix from this unit yet.'
            : `${last.length} sensors, as of the last fix.`,
          { readings: last },
        );
      }
      const from = Date.parse(rawFrom);
      const to = input.to === undefined ? Date.now() : Date.parse(String(input.to));
      if (Number.isNaN(from) || Number.isNaN(to)) {
        return fail(
          'bad_request',
          'from and to are ISO timestamps',
          'Send `2026-01-02T00:00:00Z`, or leave both out for the last reading.',
        );
      }
      if (to - from > limits.sensors.longestWindow) {
        return fail(
          'bad_request',
          `a series reaches ${Math.round(limits.sensors.longestWindow / 86_400_000)} days at the most`,
          'Ask for a shorter window, or run a report for the whole period instead.',
        );
      }
      const series = await sensorSeries(id, from, to);
      if (series === null) {
        return fail(
          'not_found',
          `no unit with id ${id}`,
          'Unit ids come from `list_units`, never from a name or a plate.',
        );
      }
      return ok(
        `${series.points.length} point${series.points.length === 1 ? '' : 's'} over ${SENSORS.length} sensors.`,
        series,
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
      if (!found)
        return fail(
          'not_found',
          `no unit with id ${id}`,
          'Unit ids come from `list_units`, never from a name or a plate.',
        );
      return ok(
        `${found.total} log line${found.total === 1 ? '' : 's'}, newest first.`,
        page(found.rows, found.total, offset),
      );
    },
  },
};
