// The tachograph routes over the demo's archive. Due dates are counted from the files on every read,
// so assigning a file or tracking a unit moves the list the way the server's would. Originals and
// the export are links the browser follows, which the demo does not serve.

import {
  TACHO_DUE_DAYS,
  type TachoCompliance,
  type TachoDue,
  type TachoFile,
} from '@fleetsight/contract';
import { drivers, units } from '../fixtures';
import {
  cards,
  fileRow,
  lockGaps,
  shiftDay,
  tachoFiles,
  tachoSync,
  tracked,
  trackedCards,
} from '../fixtures/tacho.js';
import { DAY, START, ymd } from '../fixtures/time.js';
import type { Body } from './index.js';

/** The server's FS_TACHO_DUE_WARN_DAYS default. */
const WARN_DAYS = 7;
const COMPANY = { id: '6f1c2a4e-8d3b-4c7a-9e21-5b0d7f3a9c11', name: 'Demo fleet Miami' };

const paged = <K extends string, T>(key: K, rows: T[], query: URLSearchParams) => {
  const pageSize = Number(query.get('pageSize')) || 100;
  const page = Math.max(1, Number(query.get('page')) || 1);
  return {
    [key]: rows.slice((page - 1) * pageSize, page * pageSize),
    total: rows.length,
    page,
    pageSize,
  } as Record<K, T[]> & { total: number; page: number; pageSize: number };
};

function dueOf(
  subject: TachoDue['subject'],
  id: string,
  name: string,
  trackedFrom: string,
): TachoDue {
  const mine = tachoFiles.filter((f) =>
    subject === 'vehicle' ? f.vehicle?.id === id : f.driver?.id === id,
  );
  const last = mine
    .map((f) => f.lastDay)
    .filter((d): d is string => Boolean(d && d >= trackedFrom))
    .sort()
    .at(-1);
  const coveredThrough = last ?? null;
  const dueOn = shiftDay(coveredThrough ?? trackedFrom, TACHO_DUE_DAYS[subject]);
  const today = ymd(0);
  const state = today > dueOn ? 'overdue' : shiftDay(today, WARN_DAYS) >= dueOn ? 'soon' : 'ok';
  const cardExpiresOn = subject === 'driver' ? (cards[id]?.expiresOn ?? null) : null;
  return {
    subject,
    id,
    name,
    trackedFrom,
    coveredThrough,
    dueOn,
    state,
    cardExpiresOn,
    cardExpired: Boolean(cardExpiresOn && cardExpiresOn < today),
    lockGaps: subject === 'vehicle' ? (lockGaps[id] ?? []) : [],
  };
}

function dueList(query: URLSearchParams) {
  const subject = query.get('subject');
  const state = query.get('state');
  const rows = [
    ...[...tracked].map(([id, from]) =>
      dueOf('vehicle', id, units.find((u) => u.id === id)?.name ?? id, from),
    ),
    ...[...trackedCards].map(([id, from]) =>
      dueOf('driver', id, drivers.find((d) => d.id === id)?.name ?? id, from),
    ),
  ]
    .filter((row) => (!subject || row.subject === subject) && (!state || row.state === state))
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return paged('due', rows, query);
}

function fileList(query: URLSearchParams) {
  const kind = query.get('kind');
  const matched = query.get('matched');
  const vehicleId = query.get('vehicleId');
  const driverId = query.get('driverId');
  const rows = tachoFiles.filter((f) => {
    const owned = Boolean(f.vehicle || f.driver);
    return (
      (!kind || f.kind === kind) &&
      (matched === null || owned === (matched === 'true')) &&
      (!vehicleId || f.vehicle?.id === vehicleId) &&
      (!driverId || f.driver?.id === driverId)
    );
  });
  return paged('files', rows, query);
}

/** The upload's body is the file itself, which the demo cannot read: it is kept, unclaimed. */
function upload(query: URLSearchParams): TachoFile {
  const name = query.get('name');
  const file = fileRow({
    kind: name?.toUpperCase().startsWith('C_') ? 'card' : 'vu',
    fileName: name,
    firstDay: ymd(27 * DAY),
    lastDay: ymd(0),
    receivedAt: new Date().toISOString(),
    signature: 'unchecked',
  });
  tachoFiles.unshift(file);
  return file;
}

function assign(file: TachoFile, body: Body): TachoFile {
  const unit = units.find((u) => u.id === body.vehicleId);
  const driver = drivers.find((d) => d.id === body.driverId);
  if (file.kind === 'vu' && unit) {
    file.vehicle = { id: unit.id, name: unit.name };
    if (!tracked.has(unit.id)) tracked.set(unit.id, file.firstDay ?? ymd(0));
  }
  if (file.kind === 'card' && driver) {
    file.driver = { id: driver.id, name: driver.name };
    if (!trackedCards.has(driver.id)) trackedCards.set(driver.id, file.firstDay ?? ymd(0));
  }
  return file;
}

/** A working week of driving for every covered day, and Anna's long days over the limits. */
function compliance(driverId: string, from: string, to: string): TachoCompliance {
  const covered = dueOf('driver', driverId, '', trackedCards.get(driverId) ?? from).coveredThrough;
  const days: TachoCompliance['days'] = [];
  const gaps: TachoCompliance['gaps'] = [];
  for (let date = from; date <= to; date = shiftDay(date, 1)) {
    if (!covered || date > covered) {
      const open = gaps.at(-1);
      if (open && shiftDay(open.to, 1) === date) open.to = date;
      else gaps.push({ from: date, to: date });
      continue;
    }
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const resting = weekday === 0 || weekday === 6;
    const driving = resting ? 0 : 420 + ((date.charCodeAt(9) * 37) % 150);
    const work = resting ? 0 : 60;
    const availability = resting ? 0 : 30;
    days.push({
      date,
      driving,
      work,
      availability,
      rest: 1440 - driving - work - availability,
      unknown: 0,
    });
  }
  const long = driverId === 'd1' ? days.filter((d) => d.driving > 0).slice(-3, -1) : [];
  for (const d of long) {
    d.rest -= 640 - d.driving;
    d.driving = 640;
  }
  const infringements: TachoCompliance['infringements'] = long.flatMap((d) => [
    {
      rule: 'daily_driving' as const,
      severity: 'serious' as const,
      start: `${d.date}T05:30:00.000Z`,
      end: `${d.date}T17:10:00.000Z`,
      measuredMinutes: 640,
      limitMinutes: 600,
      message: 'Daily driving of 10 h 40 min is over the extended 10 h.',
    },
    {
      rule: 'continuous_driving' as const,
      severity: 'minor' as const,
      start: `${d.date}T05:30:00.000Z`,
      end: `${d.date}T10:25:00.000Z`,
      measuredMinutes: 295,
      limitMinutes: 270,
      message: 'Driving for 4 h 55 min without a 45 min break.',
    },
  ]);
  return {
    driverId,
    from,
    to,
    timeZone: 'Europe/Warsaw',
    files: tachoFiles.filter((f) => f.driver?.id === driverId).length,
    infringements,
    days,
    gaps,
  };
}

function sync(method: string, one: string | undefined, body: Body): unknown {
  if (method === 'POST' && one === 'companies')
    return { companies: [{ ...COMPANY, parentId: null }] };
  if (method === 'POST' && one === 'run') {
    tachoSync.lastRunAt = new Date().toISOString();
    tachoSync.checkpoint = new Date(START).toISOString();
    return tachoSync;
  }
  if (one) return undefined;
  if (method === 'PUT' && body.companyId) {
    Object.assign(tachoSync, { configured: true, company: COMPANY });
  }
  if (method === 'DELETE') {
    Object.assign(tachoSync, {
      configured: false,
      company: null,
      checkpoint: null,
      lastRunAt: null,
    });
    return { ok: true };
  }
  return tachoSync;
}

export function handleTacho(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root !== 'tacho') return undefined;
  if (one === 'due' && method === 'GET') return dueList(query);
  if (one === 'sync') return sync(method, two, body);
  if (one === 'units' && two) {
    if (method === 'PUT' && typeof body.trackedFrom === 'string') {
      tracked.set(two, body.trackedFrom);
      return { vehicleId: two, trackedFrom: body.trackedFrom };
    }
    if (method === 'DELETE') return tracked.delete(two) ? { ok: true } : undefined;
  }
  if (one === 'drivers' && two && seg[3] === 'compliance') {
    const from = query.get('from') ?? ymd(28 * DAY);
    return compliance(two, from, query.get('to') ?? ymd(0));
  }
  if (one !== 'files') return undefined;
  if (!two) return method === 'POST' ? upload(query) : fileList(query);
  const file = tachoFiles.find((f) => f.id === two);
  if (!file || seg[3]) return undefined;
  if (method === 'PATCH') return assign(file, body);
  return {
    file,
    warnings:
      file.completeness === 'damaged' ? ['Not a tachograph file: no known block at offset 0.'] : [],
    verifier: 'dddparser 0.3.0',
  };
}
