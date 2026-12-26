// Tachograph due reads for the hosted navigation flow: a unit with an open lock gap, an expired
// driver card and an on-time card, plus the filtered queries the flow requests.
import { LIMITS } from '../config/limits';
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

const PAGE = [
  ['page', '1'],
  ['pageSize', String(LIMITS.pageSize)],
] as const;

export const TACHO_DUE_PAGE = PAGE;
export const TACHO_DUE_DRIVER = [['subject', 'driver'], ...PAGE] as const;
export const TACHO_DUE_DRIVER_OVERDUE = [
  ['subject', 'driver'],
  ['state', 'overdue'],
  ...PAGE,
] as const;
