import type { Driver, DriverAssignment, DriverGroup, DriverIdent } from '@/api';
import { back, DAY, pick, ymd } from './time.js';
import { units } from './units.js';

export const drivers: Driver[] = [
  ['Anna Kowalska', '1001', 'active', 400],
  ['Piotr Nowak', '1002', 'active', 300],
  ['Marek Zielinski', '1003', 'active', 200],
  ['Ewa Wisniewska', '1004', 'left', 500],
  ['Tomasz Lewandowski', null, 'active', 60],
].map(([name, employeeNumber, status, age], i) => ({
  id: `d${i + 1}`,
  name: name as string,
  employeeNumber: employeeNumber as string | null,
  status: status as Driver['status'],
  trackingSince: ymd((age as number) * DAY),
  erasedAt: null,
  createdAt: back((age as number) * DAY),
}));

export const driverGroups: DriverGroup[] = [
  {
    id: 'dg1',
    name: 'City deliveries',
    revision: 1,
    driverIds: ['d1', 'd2'],
    createdAt: back(180 * DAY),
    deletedAt: null,
  },
  {
    id: 'dg2',
    name: 'Former night shift',
    revision: 3,
    driverIds: ['d3'],
    createdAt: back(360 * DAY),
    deletedAt: back(7 * DAY),
  },
];

export type StoredIdent = DriverIdent & { driverId: string };

export const idents: StoredIdent[] = [
  {
    id: 'di1',
    driverId: 'd1',
    kind: 'tacho_card',
    value: '1000000012345001',
    issuingState: 'PL',
    expiresOn: ymd(-700 * DAY),
    validFrom: back(300 * DAY),
    validTo: null,
  },
  {
    id: 'di2',
    driverId: 'd2',
    kind: 'ibutton',
    value: '0123456789AB',
    issuingState: null,
    expiresOn: null,
    validFrom: back(200 * DAY),
    validTo: null,
  },
  {
    id: 'di3',
    driverId: 'd2',
    kind: 'rfid',
    value: 'A1B2C3D4',
    issuingState: null,
    expiresOn: null,
    validFrom: back(280 * DAY),
    validTo: back(200 * DAY),
  },
];

/** Each driver has driven a few units, the active ones are in one now; manual rows are the ones the console may correct. */
export const assignments: DriverAssignment[] = drivers.flatMap((driver, d) =>
  [
    ['tacho', 40 * DAY, 30 * DAY],
    ['manual', 20 * DAY, 12 * DAY],
    ['ident', 10 * DAY, d < 3 ? null : 4 * DAY],
  ].map(([source, from, to], n) => {
    const unit = pick(units, d * 3 + n);
    return {
      id: `da${d + 1}-${n}`,
      driverId: driver.id,
      vehicleId: unit.id,
      vehicleName: unit.name,
      beganAt: back(from as number),
      endedAt: to === null ? null : back(to as number),
      source: source as DriverAssignment['source'],
    };
  }),
);

/** Whoever is in a unit at the moment of its trip's start, as the server reads it from the assignments. */
export function driverAt(vehicleId: string, at: number): { id: string; name: string } | null {
  const found = assignments.find(
    (a) =>
      a.vehicleId === vehicleId &&
      Date.parse(a.beganAt) <= at &&
      (a.endedAt === null || Date.parse(a.endedAt) > at),
  );
  const driver = found && drivers.find((d) => d.id === found.driverId);
  return driver ? { id: driver.id, name: driver.name } : null;
}
