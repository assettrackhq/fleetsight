// The demo's tachograph archive: four tracked units and four driver cards, each due at a different
// distance (one overdue, one soon, the rest fine, one never downloaded), a few files nobody has
// claimed yet and one that could not be read.

import type { TachoFile, TachoSyncState } from '@/api';
import { drivers, idents } from './drivers.js';
import { back, DAY, MIN, ymd } from './time.js';
import { units } from './units.js';

/** The date `days` after a `YYYY-MM-DD`, in UTC, as the server shifts days. */
export const shiftDay = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Which vehicles are tracked and from which day; a matched VU file tracks its vehicle. */
export const tracked = new Map<string, string>([
  ['v1', ymd(400 * DAY)],
  ['v3', ymd(300 * DAY)],
  ['v5', ymd(260 * DAY)],
  ['v7', ymd(30 * DAY)],
]);

/** Days since the last day each subject's newest download covers, and how many came before it. */
const VU_HISTORY: [string, number, number][] = [
  ['v1', 95, 3],
  ['v3', 70, 3],
  ['v5', 86, 2],
];
const CARD_HISTORY: [string, number, number][] = [
  ['d1', 6, 4],
  ['d2', 23, 4],
  ['d3', 31, 3],
];

/** The card each driver holds; Anna's is the one the drivers fixture already knows. */
export const cards: Record<string, { number: string; expiresOn: string }> = {
  d1: { number: idents[0]!.value, expiresOn: idents[0]!.expiresOn ?? ymd(-700 * DAY) },
  d2: { number: '1000000023456002', expiresOn: ymd(-20 * DAY) },
  d3: { number: '1000000034567003', expiresOn: ymd(-900 * DAY) },
  d5: { number: '1000000045678005', expiresOn: ymd(-1200 * DAY) },
};

/** Drivers whose cards are tracked, from the day they were given to the fleet. */
export const trackedCards = new Map<string, string>([
  ['d1', ymd(400 * DAY)],
  ['d2', ymd(300 * DAY)],
  ['d3', ymd(200 * DAY)],
  ['d5', ymd(20 * DAY)],
]);

let next = 0;

export function fileRow(over: Partial<TachoFile> & Pick<TachoFile, 'kind'>): TachoFile {
  next += 1;
  const lastDay = over.lastDay ?? null;
  const downloadedAt = lastDay
    ? `${shiftDay(lastDay, 1)}T07:${String(10 + (next % 40))}:00.000Z`
    : null;
  return {
    id: `t${next}`,
    fileName: null,
    size: over.kind === 'vu' ? 412_000 + next * 3_217 : 26_000 + next * 811,
    sha256: Array.from({ length: 8 }, (_, i) =>
      ((next * 2_654_435_761 + i * 40_503) >>> 0).toString(16).padStart(8, '0'),
    ).join(''),
    source: 'upload',
    receivedAt: downloadedAt
      ? new Date(Date.parse(downloadedAt) + 25 * MIN).toISOString()
      : back(next * MIN),
    downloadedAt,
    firstDay: null,
    lastDay,
    completeness: 'full',
    generation: 'gen2v2',
    cardType: over.kind === 'card' ? 'driver' : null,
    signature: 'valid',
    identity: { vin: null, plate: null, plateNation: null, cardNumber: null, cardNation: null },
    vehicle: null,
    driver: null,
    ...over,
  };
}

const unitOf = (id: string) => units.find((u) => u.id === id)!;
const driverOf = (id: string) => drivers.find((d) => d.id === id)!;

const vuFiles = VU_HISTORY.flatMap(([id, ago, count]) => {
  const unit = unitOf(id);
  return Array.from({ length: count }, (_, k) => {
    const lastDay = ymd((ago + k * 85) * DAY);
    return fileRow({
      kind: 'vu',
      fileName: `M_${lastDay.replaceAll('-', '')}_0710_${unit.plate.replace(' ', '')}_${unit.vin}.DDD`,
      firstDay: shiftDay(lastDay, -88),
      lastDay,
      generation: id === 'v1' ? 'gen1' : 'gen2v2',
      source: k === 0 && id === 'v3' ? 'tachosync' : 'upload',
      identity: {
        vin: unit.vin,
        plate: unit.plate,
        plateNation: 'PL',
        cardNumber: null,
        cardNation: null,
      },
      vehicle: { id, name: unit.name },
    });
  });
});

const cardFiles = CARD_HISTORY.flatMap(([id, ago, count]) => {
  const driver = driverOf(id);
  const surname = driver.name.split(' ').at(-1)!.toUpperCase();
  return Array.from({ length: count }, (_, k) => {
    const lastDay = ymd((ago + k * 21) * DAY);
    return fileRow({
      kind: 'card',
      fileName: `C_${lastDay.replaceAll('-', '')}_0705_${driver.name[0]}_${surname}_${cards[id]!.number}.DDD`,
      firstDay: shiftDay(lastDay, -27),
      lastDay,
      identity: {
        vin: null,
        plate: null,
        plateNation: null,
        cardNumber: cards[id]!.number,
        cardNation: 'PL',
      },
      driver: { id, name: driver.name },
    });
  });
});

/** Files whose owner is not known: a hired truck, a new driver's card, and one unreadable file. */
const unclaimed = [
  fileRow({
    kind: 'vu',
    fileName: 'M_hired_truck.DDD',
    firstDay: ymd(60 * DAY),
    lastDay: ymd(2 * DAY),
    completeness: 'partial',
    identity: {
      vin: 'WDB9634031L123456',
      plate: 'WX 4821K',
      plateNation: 'PL',
      cardNumber: null,
      cardNation: null,
    },
  }),
  fileRow({
    kind: 'card',
    fileName: 'C_new_driver.DDD',
    firstDay: ymd(28 * DAY),
    lastDay: ymd(1 * DAY),
    identity: {
      vin: null,
      plate: null,
      plateNation: null,
      cardNumber: '1000000099887001',
      cardNation: 'PL',
    },
  }),
  fileRow({
    kind: 'vu',
    fileName: 'export (3).ddd',
    size: 1_024,
    completeness: 'damaged',
    generation: null,
    signature: 'unchecked',
  }),
];

/** Newest received first, as the server lists them. */
export const tachoFiles: TachoFile[] = [...vuFiles, ...cardFiles, ...unclaimed].sort((a, b) =>
  b.receivedAt.localeCompare(a.receivedAt),
);

/** A company lock on Truck 4 by a card this fleet has not downloaded with. */
export const lockGaps: Record<
  string,
  { lockIn: string; lockOut: string | null; companyName: string }[]
> = {
  v5: [
    { lockIn: back(140 * DAY), lockOut: back(120 * DAY), companyName: 'Baltic Haulage Sp. z o.o.' },
  ],
};

export const tachoSync: TachoSyncState = {
  configured: false,
  company: null,
  canStore: true,
  running: false,
  checkpoint: null,
  lastRunAt: null,
  lastError: null,
  imported: 0,
};
