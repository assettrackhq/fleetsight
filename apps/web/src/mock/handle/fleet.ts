import { UNIT_COLORS, UNIT_ICONS, type UnitColor, type UnitIcon } from '@fleetsight-core/contract';
import { back, DAY, MIN, unitGroups, units, ymd, zones } from '../fixtures';
import {
  messagesFor,
  sdClipsFor,
  sensorsFor,
  seriesFor,
  trackFor,
  tripsFor,
  unitsOf,
  usageFor,
} from '../query';
import type { Body } from './index.js';
import { handleTrip } from './trips.js';
import { importAnswer } from './unitImport.js';

export function handleFleet(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root === 'unit-groups') return unitGroupsAnswer(method, one, body);
  if (root === 'sensors') {
    const many = unitsOf(query);
    return {
      units: units
        .filter((u) => !many || many.includes(u.id))
        .map((u) => ({ unitId: u.id, sensors: sensorsFor(u) })),
    };
  }
  if (root === 'vehicles') {
    if (one === 'import' && method === 'POST') return importAnswer(body);
    if (!one) return { vehicles: units };
    const u = units.find((x) => x.id === one);
    if (!u) return undefined;
    if (!two && method === 'PATCH') {
      if (typeof body.name === 'string') u.name = body.name;
      if (typeof body.plate === 'string') u.plate = body.plate;
      if (typeof body.vin === 'string') u.vin = body.vin.trim().toUpperCase();
      if (UNIT_ICONS.includes(body.icon as UnitIcon)) u.icon = body.icon as UnitIcon;
      if (UNIT_COLORS.includes(body.color as UnitColor)) u.color = body.color as UnitColor;
      if (Array.isArray(body.channels)) u.channels = body.channels as typeof u.channels;
      return u;
    }
    if (two === 'vin')
      return {
        vin: u.vin,
        vehicle: u.vin
          ? {
              make: 'VOLVO TRUCK',
              model: 'FH',
              year: '2022',
              body: 'Truck-Tractor',
              fuel: 'Diesel',
              engine: '12.8 L · 6 cyl · 500 hp',
              country: 'SWEDEN',
            }
          : null,
      };
    if (two === 'messages') return messagesFor(u, query.get('from') ?? '', query.get('to') ?? '');
    if (two === 'sensors' && seg[3] === 'series')
      return seriesFor(
        u,
        query.get('from') ?? '',
        query.get('to') ?? '',
        query.get('every') === '1',
      );
    if (two === 'sensors') return { sensors: sensorsFor(u) };
    if (two === 'trips' && seg[3]) return handleTrip(u, method, seg[3], query, body ?? {});
    if (two === 'days') {
      const from = query.get('from') ?? '';
      const to = query.get('to') ?? '';
      const days: {
        day: string;
        messages: number;
        trips: number;
        events: number;
        media: number;
      }[] = [];
      const i = Number(u.id.slice(1)) || 1;
      for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += DAY) {
        const d = new Date(t).toISOString().slice(0, 10);
        const n = new Date(t).getUTCDate() + i;
        // A quiet day now and then, so the strip shows what an empty one looks like.
        const quiet = n % 6 === 0;
        days.push({
          day: d,
          messages: quiet ? 0 : 380 + ((n * 37) % 160),
          // The day's own trips, so the strip, the timeline and the card count the same ones.
          trips: quiet ? 0 : tripsFor(u, d).length,
          events: quiet ? 0 : n % 4,
          media: quiet ? 0 : (n * 3) % 7,
        });
      }
      return { days };
    }
    if (two === 'trips') {
      const from = Date.parse(query.get('from') ?? '');
      const to = Date.parse(query.get('to') ?? '');
      if (Number.isNaN(from) || Number.isNaN(to)) {
        return { trips: tripsFor(u, query.get('day') ?? ymd(DAY)) };
      }
      const days: string[] = [];
      for (let t = from - DAY; t <= to + DAY; t += DAY)
        days.push(new Date(t).toISOString().slice(0, 10));
      return {
        trips: days
          .flatMap((d) => tripsFor(u, d))
          .filter((t) => Date.parse(t.begin) >= from && Date.parse(t.begin) <= to),
      };
    }
    if (two === 'data') {
      const usage = usageFor();
      return { usage, monthBytes: u.dataMonthBytes, totalBytes: u.dataTotalBytes };
    }
    if (two === 'track')
      return { points: trackFor(u, query.get('from') ?? '', query.get('to') ?? '') };
    if (two === 'sd') return { clips: sdClipsFor(u, query.get('from')) };
    return u;
  }

  if (root === 'cameras' && one === 'knocking') {
    return {
      cameras: [
        {
          ident: '8617020988431',
          firstSeenAt: back(40 * MIN),
          lastSeenAt: back(2 * MIN),
          ip: '81.224.44.12',
        },
      ],
    };
  }

  if (root === 'zones') return { zones };
  return undefined;
}

/// The demo's groups, changed in memory like the rest of the demo: names unique, members in fleet order.
function unitGroupsAnswer(method: string, id: string | undefined, body: Body): unknown {
  const sorted = () => unitGroups.sort((a, b) => a.name.localeCompare(b.name));
  const membersOf = (ids: unknown) =>
    units.filter((u) => Array.isArray(ids) && ids.includes(u.id)).map((u) => u.id);
  if (!id && method === 'POST') {
    const made = {
      id: `g${Date.now().toString(36)}`,
      name: String(body.name ?? '').trim(),
      unitIds: membersOf(body.unitIds),
      createdAt: new Date().toISOString(),
    };
    unitGroups.push(made);
    sorted();
    return made;
  }
  if (!id) return { groups: sorted() };
  const found = unitGroups.find((one) => one.id === id);
  if (!found) return undefined;
  if (method === 'DELETE') {
    unitGroups.splice(unitGroups.indexOf(found), 1);
    return { ok: true };
  }
  if (method === 'PATCH') {
    if (typeof body.name === 'string') found.name = body.name.trim();
    if (body.unitIds !== undefined) found.unitIds = membersOf(body.unitIds);
    sorted();
  }
  return found;
}
