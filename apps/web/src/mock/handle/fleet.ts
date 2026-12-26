import {
  DEVICE_KINDS,
  type DeviceLogEntry,
  deviceIdOf,
  isDeviceProtocol,
  type Unit,
  type UnitColor,
  type UnitIcon,
} from '@routly/contract';
import { UNIT_COLORS, UNIT_ICONS } from '@routly/contract/plain';
import { back, DAY, HOUR, MIN, unitGroups, units, withZones, ymd } from '../fixtures';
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
import { sensorConfigAnswer } from '../sensors';
import {
  detachAnswer,
  followAnswer,
  sensorTemplatesAnswer,
  withTemplate,
} from '../sensorTemplates';
import type { Body } from './index.js';
import { handleTrip } from './trips.js';
import { importAnswer, unheard } from './unitImport.js';
import { patchTrip } from './unitTrip.js';

export function handleFleet(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root === 'unit-groups' && two === 'units') return memberAnswer(method, one, seg[3]);
  if (root === 'unit-groups') return unitGroupsAnswer(method, one, body);
  if (root === 'sensor-templates')
    return sensorTemplatesAnswer(method, one, two, seg[3], body, query);
  if (root === 'sensors') {
    const many = unitsOf(query);
    const asked = units.filter((u) => !many || many.includes(u.id));
    // The demo fleet fits one page; a later page is empty, as the server answers past the last.
    const page = Math.max(1, Number(query.get('page')) || 1);
    return {
      units: page === 1 ? asked.map((u) => ({ unitId: u.id, sensors: sensorsFor(u) })) : [],
      total: asked.length,
      page,
      pageSize: asked.length,
    };
  }
  if (root === 'vehicles') {
    if (one === 'import' && method === 'POST') return importAnswer(body);
    if (!one && method === 'POST') return newUnitAnswer(body);
    if (!one) return { vehicles: units.map(withZones) };
    const u = units.find((x) => x.id === one);
    if (!u) return undefined;
    if (!two && method === 'PATCH') {
      if (typeof body.name === 'string') u.name = body.name;
      if (typeof body.plate === 'string') u.plate = body.plate;
      if (typeof body.vin === 'string') u.vin = body.vin.trim().toUpperCase();
      if (typeof body.model === 'string') u.model = body.model.trim();
      const wasTracker = isTracker(u.expectedProtocol ?? u.protocol);
      if (isDeviceProtocol(body.protocol)) u.expectedProtocol = body.protocol;
      if (isTracker(u.expectedProtocol ?? u.protocol)) {
        u.cameraChannels = null;
        u.channels = [];
      } else if (typeof body.cameraChannels === 'number' || body.cameraChannels === null) {
        u.cameraChannels = body.cameraChannels || null;
      } else if (wasTracker) {
        u.cameraChannels = 2;
        u.channels = [1, 2].map((n) => ({ name: `Channel ${n}`, on: true }));
      }
      if (typeof body.ident === 'string') {
        const read = deviceIdOf(u.expectedProtocol ?? 'jt808', body.ident);
        if ('error' in read) return refused(read.error, 400);
        u.ident = read.ident;
      }
      if (UNIT_ICONS.includes(body.icon as UnitIcon)) u.icon = body.icon as UnitIcon;
      if (UNIT_COLORS.includes(body.color as UnitColor)) u.color = body.color as UnitColor;
      if (Array.isArray(body.channels)) u.channels = body.channels as typeof u.channels;
      if (body.trip !== undefined) {
        const refused = patchTrip(u, body.trip);
        if (refused) return refused;
      }
      return withZones(u);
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
    if (two === 'sensors' && seg[3] === 'template') return followAnswer(u.id, body ?? {});
    if (two === 'sensors' && seg[3] === 'config' && seg[5] === 'detach' && seg[4])
      return detachAnswer(u.id, seg[4]);
    if (two === 'sensors' && seg[3] === 'config')
      return withTemplate(u.id, sensorConfigAnswer(u.id, method, seg[4], body ?? {}));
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
    if (two === 'log') return deviceLogFor(u, query);
    if (two === 'reach' && method === 'POST')
      return u.connected
        ? { state: 'answered', rttMs: 380 + (Number(u.id.slice(1)) % 5) * 15, heartbeatSeconds: 30 }
        : { state: 'not_connected', rttMs: null, heartbeatSeconds: null };
    if (two === 'data') {
      const usage = usageFor();
      return { usage, monthBytes: u.dataMonthBytes, totalBytes: u.dataTotalBytes };
    }
    if (two === 'track')
      return { points: trackFor(u, query.get('from') ?? '', query.get('to') ?? '') };
    if (two === 'sd') return { clips: sdClipsFor(u, query.get('from')) };
    return withZones(u);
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

  return undefined;
}

const CLOSES = ['idle_timeout', 'by_device', 'replaced', 'gateway_restart', 'error'] as const;

/// A fortnight of sessions, each ending with a reason, with a parameter read and a setting in
/// most of them; a unit off the air ends on a close.
function deviceLogFor(u: Unit, query: URLSearchParams): unknown {
  const i = Number(u.id.slice(1)) || 1;
  const entries: DeviceLogEntry[] = [];
  const line = (at: number, more: Partial<DeviceLogEntry> & Pick<DeviceLogEntry, 'event'>) =>
    entries.push({ at: back(at), reason: null, detail: null, command: null, rttMs: null, ...more });
  for (let n = 0; n < 24; n += 1) {
    const opened = (n * 14 + 11 + (i % 5)) * HOUR;
    const lasted = (3 + ((n + i) % 8)) * HOUR;
    if (n > 0 || !u.connected)
      line(opened - lasted, { event: 'session.closed', reason: CLOSES[(n + i) % CLOSES.length] });
    if (n % 3 === 1) {
      line(opened - 40 * MIN, { event: 'command.sent', command: '0x8106' });
      if ((n + i) % 4 === 0)
        line(opened - 40 * MIN - 30_000, {
          event: 'command.failed',
          reason: 'no_answer',
          command: '0x8106',
        });
      else
        line(opened - 40 * MIN - 400, {
          event: 'command.answered',
          command: '0x8106',
          rttMs: 320 + ((n * 37 + i) % 180),
        });
    }
    line(opened, { event: 'session.opened' });
  }
  entries.sort((a, b) => b.at.localeCompare(a.at));
  const pageSize = Math.min(200, Number(query.get('pageSize')) || 50);
  const page = Math.max(1, Number(query.get('page')) || 1);
  return {
    entries: entries.slice((page - 1) * pageSize, page * pageSize),
    total: entries.length,
    page,
    pageSize,
  };
}

/// The demo's groups, changed in memory like the rest of the demo: names unique, members in fleet order.
/** One unit put in a group or taken out, its other members left alone. */
function memberAnswer(method: string, id: string | undefined, unitId: string | undefined): unknown {
  const group = unitGroups.find((one) => one.id === id);
  if (!group || !units.some((u) => u.id === unitId)) return undefined;
  group.unitIds = units
    .filter((u) => (u.id === unitId ? method === 'PUT' : group.unitIds.includes(u.id)))
    .map((u) => u.id);
  return group;
}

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

const isTracker = (protocol: unknown) =>
  isDeviceProtocol(protocol) && !DEVICE_KINDS[protocol].camera;

/// A unit added from the console: its ID read for its protocol, as the server reads it.
function newUnitAnswer(body: Body): unknown {
  const protocol = isDeviceProtocol(body.protocol) ? body.protocol : null;
  const typed = String(body.ident ?? '').trim();
  const read = protocol ? deviceIdOf(protocol, typed) : { ident: typed };
  if ('error' in read) return refused(read.error, 400);
  if (units.some((u) => u.ident === read.ident))
    return refused(`device ${read.ident} already belongs to a unit`, 409);
  const made = unheard(String(body.name ?? read.ident), String(body.plate ?? ''), {
    ident: read.ident,
    model: String(body.model ?? ''),
    expectedProtocol: protocol,
    protocol: null,
    cameraChannels:
      protocol && !DEVICE_KINDS[protocol].camera ? null : Number(body.cameraChannels ?? 2) || null,
  });
  if (made.cameraChannels === null) made.channels = [];
  units.push(made);
  return withZones(made);
}

const refused = (error: string, status: number) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
