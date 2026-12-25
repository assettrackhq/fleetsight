// The driver routes over the demo's fixtures. A body is checked by the contract's own schema and
// refused the way the server refuses one, so the console shows the same line a real install would.

import {
  assignmentBody,
  assignmentPatch,
  driverBody,
  driverIdentBody,
  driverPatch,
} from '@routly/contract';
import type { Driver, DriverAssignment, DriverIdent, DriverRow } from '@/api';
import { assignments, drivers, idents, type StoredIdent } from '../fixtures/drivers.js';
import { units } from '../fixtures/units.js';
import { membershipsOf } from './driverGroups.js';
import type { Body } from './index.js';

const refuse = (error: string) =>
  new Response(JSON.stringify({ error }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });

const missing = (error: string) =>
  new Response(JSON.stringify({ error }), {
    status: 404,
    headers: { 'content-type': 'application/json' },
  });

let made = 0;
const newId = (prefix: string) => `${prefix}-new${++made}`;

const currentOf = (driverId: string): DriverRow['current'] => {
  const now = assignments.find((a) => a.driverId === driverId && a.endedAt === null);
  return now ? { vehicleId: now.vehicleId, vehicleName: now.vehicleName } : null;
};

const identOf = ({ driverId: _, ...ident }: StoredIdent): DriverIdent => ident;

const newestFirst = (a: { beganAt: string }, b: { beganAt: string }) =>
  b.beganAt.localeCompare(a.beganAt);

/** The manual assignments that a span would run into, of this driver or of this vehicle. */
function overlaps(
  driverId: string,
  vehicleId: string,
  from: string,
  to: string | null,
  skip?: string,
) {
  const end = to ? Date.parse(to) : Number.POSITIVE_INFINITY;
  return assignments.some(
    (a) =>
      a.source === 'manual' &&
      a.id !== skip &&
      (a.driverId === driverId || a.vehicleId === vehicleId) &&
      Date.parse(a.beganAt) < end &&
      (a.endedAt === null || Date.parse(a.endedAt) > Date.parse(from)),
  );
}

const SPAN = 'the span runs into another manual assignment of this driver or of this vehicle';

function list(query: URLSearchParams) {
  const q = query.get('q')?.trim().toLowerCase();
  const status = query.get('status');
  const groupId = query.get('groupId');
  const found = drivers
    .filter(
      (d) =>
        (!status || d.status === status) &&
        (!groupId || membershipsOf(d.id).some((group) => group.id === groupId)) &&
        (!q || d.name.toLowerCase().includes(q) || d.employeeNumber?.toLowerCase().includes(q)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const pageSize = Number(query.get('pageSize')) || 100;
  const page = Math.max(1, Number(query.get('page')) || 1);
  const rows: DriverRow[] = found
    .slice((page - 1) * pageSize, page * pageSize)
    .map((driver) => ({ driver, current: currentOf(driver.id), groups: membershipsOf(driver.id) }));
  return { drivers: rows, total: found.length, page, pageSize };
}

function assignmentsOf(
  driver: Driver,
  method: string,
  id: string | undefined,
  query: URLSearchParams,
  body: Body,
) {
  if (method === 'GET') {
    const all = assignments.filter((a) => a.driverId === driver.id).sort(newestFirst);
    const pageSize = Number(query.get('pageSize')) || 100;
    const page = Math.max(1, Number(query.get('page')) || 1);
    return {
      assignments: all.slice((page - 1) * pageSize, page * pageSize),
      total: all.length,
      page,
      pageSize,
    };
  }
  if (method === 'POST') {
    const parsed = assignmentBody.safeParse(body);
    if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? 'Not an assignment.');
    const { vehicleId, beganAt, endedAt = null } = parsed.data;
    const unit = units.find((u) => u.id === vehicleId);
    if (!unit) return refuse('no such vehicle');
    if (endedAt && endedAt <= beganAt) return refuse('an assignment ends after it begins');
    if (overlaps(driver.id, vehicleId, beganAt, endedAt)) return refuse(SPAN);
    const made: DriverAssignment = {
      id: newId('da'),
      driverId: driver.id,
      vehicleId,
      vehicleName: unit.name,
      beganAt,
      endedAt,
      source: 'manual',
    };
    assignments.push(made);
    return made;
  }
  const found = assignments.find((a) => a.id === id && a.driverId === driver.id);
  if (!found) return missing('no such assignment');
  if (found.source !== 'manual') return refuse('only a manual assignment can be changed');
  if (method === 'DELETE') {
    assignments.splice(assignments.indexOf(found), 1);
    return { ok: true };
  }
  if (method !== 'PATCH') return undefined;
  const parsed = assignmentPatch.safeParse(body);
  if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? 'Not an assignment.');
  const beganAt = parsed.data.beganAt ?? found.beganAt;
  const endedAt = parsed.data.endedAt === undefined ? found.endedAt : parsed.data.endedAt;
  if (endedAt && endedAt <= beganAt) return refuse('an assignment ends after it begins');
  if (overlaps(driver.id, found.vehicleId, beganAt, endedAt, found.id)) return refuse(SPAN);
  Object.assign(found, { beganAt, endedAt });
  return found;
}

function identsOf(
  driver: Driver,
  method: string,
  id: string | undefined,
  end: boolean,
  body: Body,
) {
  if (method !== 'POST') return undefined;
  if (end) {
    const found = idents.find((i) => i.id === id && i.driverId === driver.id);
    if (!found) return missing('no such identifier');
    if (found.validTo) return refuse('this identifier has already ended');
    found.validTo = new Date().toISOString();
    return identOf(found);
  }
  if (driver.erasedAt) return refuse('this driver was erased; no ident can be added');
  const parsed = driverIdentBody.safeParse(body);
  if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? 'Not an identifier.');
  const { kind, value, issuingState = null, expiresOn = null } = parsed.data;
  if (kind === 'tacho_card' && !issuingState)
    return refuse("a tachograph card needs its issuing state's sign, such as PL or D");
  if (kind !== 'tacho_card' && (issuingState || expiresOn))
    return refuse('only a tachograph card has an issuing state and an expiry');
  if (
    idents.some(
      (i) => i.kind === kind && i.value === value && i.issuingState === issuingState && !i.validTo,
    )
  )
    return refuse('a current ident already has this value; end that one first');
  const made: StoredIdent = {
    id: newId('di'),
    driverId: driver.id,
    kind,
    value,
    issuingState,
    expiresOn,
    validFrom: new Date().toISOString(),
    validTo: null,
  };
  idents.push(made);
  return identOf(made);
}

export function handleDrivers(
  root: string | undefined,
  method: string,
  one: string | undefined,
  _two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root !== 'drivers') return undefined;
  if (!one) {
    if (method === 'GET') return list(query);
    if (method !== 'POST') return undefined;
    const parsed = driverBody.safeParse(body);
    if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? 'Not a driver.');
    const { name, employeeNumber = null, trackingSince = null } = parsed.data;
    const made: Driver = {
      id: newId('d'),
      name: name.trim(),
      employeeNumber,
      status: 'active',
      trackingSince,
      erasedAt: null,
      createdAt: new Date().toISOString(),
    };
    drivers.push(made);
    return made;
  }
  const driver = drivers.find((d) => d.id === one);
  if (!driver) return missing('no such driver');
  const [, , part, sub, action] = seg;
  if (!part) {
    if (method === 'GET')
      return {
        driver,
        current: currentOf(driver.id),
        groups: membershipsOf(driver.id),
        idents: idents
          .filter((i) => i.driverId === driver.id)
          .sort(
            (a, b) =>
              Number(!!a.validTo) - Number(!!b.validTo) || b.validFrom.localeCompare(a.validFrom),
          )
          .map(identOf),
      };
    if (method !== 'PATCH') return undefined;
    if (driver.erasedAt) return refuse('this driver was erased and cannot be changed');
    const parsed = driverPatch.safeParse(body);
    if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? 'Not a driver.');
    Object.assign(driver, parsed.data);
    return driver;
  }
  if (part === 'erase' && method === 'POST') {
    if (!driver.erasedAt) {
      Object.assign(driver, {
        name: 'Erased driver',
        employeeNumber: null,
        status: 'left',
        erasedAt: new Date().toISOString(),
      });
      for (const ident of idents.filter((i) => i.driverId === driver.id))
        idents.splice(idents.indexOf(ident), 1);
    }
    return driver;
  }
  if (part === 'idents') return identsOf(driver, method, sub, action === 'end', body);
  if (part === 'assignments') return assignmentsOf(driver, method, sub, query, body);
  return undefined;
}
