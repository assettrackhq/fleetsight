// Tachograph due reads for the hosted navigation flow: a unit with an open lock gap, an expired
// driver card and an on-time card, plus the filtered queries the flow requests. After the
// populated vehicle/driver detail flow, the staged fixture answers the unfiltered list as an
// install with nothing tracked, so the hosted empty screenshot reflects changed install state.
import { LIMITS } from '../config/limits';
import type { FixtureRead, FixtureResponse } from './fixtures';
import type { TachoDueList } from './schema';

export const TACHO_DUE: TachoDueList = {
  due: [
    {
      subject: 'vehicle',
      id: 'fixture-1',
      name: 'Evidence vehicle 1',
      trackedFrom: '2026-09-26',
      coveredThrough: null,
      dueOn: '2026-12-25',
      state: 'overdue',
      cardExpiresOn: null,
      cardExpired: false,
      lockGaps: [
        {
          lockIn: '2026-12-20T08:00:00.000Z',
          lockOut: null,
          companyName: 'Nordic Freight',
        },
      ],
    },
    {
      subject: 'driver',
      id: 'fixture-driver-1',
      name: 'Evidence driver 1',
      trackedFrom: '2026-10-01',
      coveredThrough: '2026-12-01',
      dueOn: '2026-12-29',
      state: 'soon',
      cardExpiresOn: '2026-12-01',
      cardExpired: true,
      lockGaps: [],
    },
    {
      subject: 'driver',
      id: 'fixture-driver-2',
      name: 'Evidence driver 2',
      trackedFrom: '2026-10-15',
      coveredThrough: '2026-11-15',
      dueOn: '2027-01-15',
      state: 'ok',
      cardExpiresOn: '2027-08-01',
      cardExpired: false,
      lockGaps: [],
    },
  ],
  total: 3,
  page: 1,
  pageSize: LIMITS.pageSize,
};

export const TACHO_DUE_EMPTY: TachoDueList = {
  due: [],
  total: 0,
  page: 1,
  pageSize: LIMITS.pageSize,
};

const PAGE = [
  ['page', '1'],
  ['pageSize', String(LIMITS.pageSize)],
] as const;

const slice = (predicate: (due: TachoDueList['due'][number]) => boolean): TachoDueList => {
  const due = TACHO_DUE.due.filter(predicate);
  return { due, total: due.length, page: 1, pageSize: LIMITS.pageSize };
};

const VEHICLE = slice((due) => due.subject === 'vehicle');
const DRIVER = slice((due) => due.subject === 'driver');

export const TACHO_DUE_PAGE = PAGE;
export const TACHO_DUE_VEHICLE = [['subject', 'vehicle'], ...PAGE] as const;
export const TACHO_DUE_DRIVER = [['subject', 'driver'], ...PAGE] as const;
export const TACHO_DUE_DRIVER_OVERDUE = [
  ['subject', 'driver'],
  ['state', 'overdue'],
  ...PAGE,
] as const;

export const tachoReads: readonly FixtureRead[] = [
  { path: '/v1/tacho/due', query: TACHO_DUE_PAGE, answer: TACHO_DUE },
  { path: '/v1/tacho/due', query: TACHO_DUE_VEHICLE, answer: VEHICLE },
  { path: '/v1/tacho/due', query: TACHO_DUE_DRIVER, answer: DRIVER },
  { path: '/v1/tacho/due', query: TACHO_DUE_DRIVER_OVERDUE, answer: TACHO_DUE_EMPTY },
];

export interface TachoFixtureStage {
  vehicleOpened: boolean;
  driverOpened: boolean;
  empty: boolean;
}

export const newTachoFixtureStage = (): TachoFixtureStage => ({
  vehicleOpened: false,
  driverOpened: false,
  empty: false,
});

const sameQuery = (url: URL, query: readonly (readonly [string, string])[]) =>
  JSON.stringify([...url.searchParams.entries()].sort()) === JSON.stringify([...query].sort());

/**
 * Populated until both detail flows finish; the next unfiltered list read shows an empty install.
 * Unknown queries still fall through, so the transport's exact-query refusal remains.
 */
export function tachoDueRead(url: URL, stage: TachoFixtureStage): FixtureResponse | null {
  if (url.pathname !== '/v1/tacho/due') return null;
  const page = sameQuery(url, TACHO_DUE_PAGE);
  const vehicle = sameQuery(url, TACHO_DUE_VEHICLE);
  const driver = sameQuery(url, TACHO_DUE_DRIVER);
  const driverOverdue = sameQuery(url, TACHO_DUE_DRIVER_OVERDUE);
  if (!page && !vehicle && !driver && !driverOverdue) return null;
  if (stage.empty) return { status: 200, answer: TACHO_DUE_EMPTY };
  if (page) {
    if (stage.vehicleOpened && stage.driverOpened) {
      stage.empty = true;
      return { status: 200, answer: TACHO_DUE_EMPTY };
    }
    return { status: 200, answer: TACHO_DUE };
  }
  if (vehicle) {
    stage.vehicleOpened = true;
    return { status: 200, answer: VEHICLE };
  }
  if (driver) {
    // The list also asks for driver cards before any detail is opened; only a driver lookup
    // after the vehicle card has been opened is the detail flow.
    if (stage.vehicleOpened) stage.driverOpened = true;
    return { status: 200, answer: DRIVER };
  }
  return { status: 200, answer: TACHO_DUE_EMPTY };
}
