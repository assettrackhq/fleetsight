import type { Comment, SavedReport } from '@/api';

import { back, DAY, HOUR, MIN } from './time.js';

const TRIP = [{ field: 'kind', op: '=', value: 'trip' }];
const IDLE = [{ field: 'kind', op: '=', value: 'idle' }];

/// The three starters every install begins with, as the server seeds them, and two of the demo
/// fleet's own. Ids of the starters are the names the console used to ask them by.
export const saved: SavedReport[] = [
  {
    id: 'trips',
    name: 'Trips',
    spec: {
      source: 'trips',
      filter: TRIP,
      columns: [
        'unit',
        'began',
        'ended',
        'distanceKm',
        'durationMin',
        'idleMin',
        'maxSpeedKmh',
        'events',
      ],
      sort: [{ by: 'unit' }, { by: 'began' }],
      totals: true,
    },
    lastRunAt: back(3 * HOUR),
  },
  {
    id: 'utilization',
    name: 'Utilisation',
    spec: {
      source: 'trips',
      groupBy: [{ field: 'unitId' }],
      metrics: [
        { field: 'day', agg: 'countDistinct', as: 'days', label: 'Days used', where: TRIP },
        { field: 'began', agg: 'count', as: 'trips', label: 'Trips', where: TRIP },
        { field: 'distanceKm', agg: 'sum', where: TRIP },
        { field: 'durationMin', agg: 'sum', as: 'drivingMin', label: 'Driving', where: TRIP },
        { field: 'durationMin', agg: 'sum', as: 'idleMin', label: 'Idling', where: IDLE },
        { field: 'began', agg: 'min', as: 'firstMove', label: 'First move', where: TRIP },
        { field: 'ended', agg: 'max', as: 'lastMove', label: 'Last move', where: TRIP },
      ],
      columns: [
        'unit',
        'days',
        'trips',
        'distanceKm',
        'drivingMin',
        'idleMin',
        'idleShare',
        'firstMove',
        'lastMove',
      ],
      dense: true,
      totals: true,
    },
    lastRunAt: back(2 * DAY),
  },
  {
    id: 'camera_health',
    name: 'Camera health',
    spec: {
      source: 'health',
      groupBy: [{ field: 'unitId' }],
      metrics: [
        { field: 'onlineHours', agg: 'sum' },
        { field: 'windowHours', agg: 'sum' },
        { field: 'clips', agg: 'sum' },
        { field: 'events', agg: 'sum' },
        { field: 'dataBytes', agg: 'sum' },
      ],
      columns: [
        'unit',
        'onlineShare',
        'quietHours',
        'clips',
        'events',
        'cameraStatus',
        'cameraReason',
        'dataBytes',
        'lastSeen',
      ],
      dense: true,
      totals: true,
    },
    lastRunAt: back(5 * HOUR),
  },
  {
    id: 'sr1',
    name: 'Alarms by type, weekly',
    spec: {
      source: 'events',
      groupBy: [{ field: 'day', granularity: 'week' }, { field: 'type' }],
      metrics: [{ field: 'events', agg: 'sum', label: 'Alarms' }],
      columns: ['day', 'type', 'events'],
      sort: [{ by: 'day' }, { by: 'events', dir: 'desc' }],
      totals: true,
    },
    lastRunAt: back(DAY),
  },
  {
    id: 'sr2',
    name: 'Distance by unit group',
    spec: {
      source: 'trips',
      filter: TRIP,
      groupBy: [{ field: 'unitGroup' }],
      metrics: [
        { field: 'distanceKm', agg: 'sum', label: 'Distance' },
        { field: 'durationMin', agg: 'sum', as: 'drivingMin', label: 'Driving' },
      ],
      columns: ['unitGroup', 'distanceKm', 'drivingMin'],
      sort: [{ by: 'distanceKm', dir: 'desc' }],
      totals: true,
    },
    lastRunAt: null,
  },
];

export const comments: Comment[] = [
  {
    id: 'c1',
    eventId: 'e1',
    authorId: 'u2',
    authorName: 'Sam Lind',
    kind: 'comment',
    body: 'Lorry pulled out of the side road without looking. Driver did well.',
    at: back(2 * HOUR),
  },
  {
    id: 'c2',
    eventId: 'e1',
    authorId: 'u1',
    authorName: 'Alex Berg',
    kind: 'comment',
    body: 'Agreed. Keeping the clip for the insurer and closing this.',
    at: back(90 * MIN),
  },
];
