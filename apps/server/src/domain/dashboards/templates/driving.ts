import { byDay, count, daily, distinct, idling, max, onTrips, perDay, sum } from './kit.js';
import type { Template } from './types.js';

const perDayByKind = [{ field: 'day', granularity: 'day' }, { field: 'kind' }];

export const DRIVING: Template[] = [
  {
    id: 'fleet-day',
    group: 'driving',
    name: 'Fleet day',
    about:
      'One lane per unit across the day: where it drove, stood with the engine on, parked, and the events on the way.',
    days: 1,
    widgets: [
      {
        title: 'Units out',
        layout: { x: 0, y: 0, w: 3, h: 2 },
        query: { source: 'trips', metrics: [onTrips(distinct('unitId', 'Units', 'units'))] },
        view: { kind: 'number', field: 'units' },
      },
      {
        title: 'Driving',
        layout: { x: 3, y: 0, w: 3, h: 2 },
        query: { source: 'trips', metrics: [onTrips(sum('durationMin', 'Driving'))] },
        view: { kind: 'number', field: 'durationMin' },
      },
      {
        title: 'Idling',
        layout: { x: 6, y: 0, w: 3, h: 2 },
        query: { source: 'trips', metrics: [idling('Idling')] },
        view: { kind: 'number', field: 'idleMin' },
      },
      {
        title: 'Events',
        layout: { x: 9, y: 0, w: 3, h: 2 },
        query: { source: 'trips', metrics: [onTrips(sum('events', 'Events'))] },
        view: { kind: 'number', field: 'events' },
      },
      {
        title: 'The day, unit by unit',
        layout: { x: 0, y: 2, w: 12, h: 10 },
        query: {
          source: 'trips',
          columns: ['unit', 'kind', 'began', 'ended'],
          sort: [{ by: 'unit' }, { by: 'began' }],
          limit: 500,
        },
        view: { kind: 'lanes' },
      },
    ],
  },
  {
    id: 'driving-week',
    group: 'driving',
    name: 'Driving this week',
    about: 'Distance, time and trips, by day and by unit.',
    days: 7,
    widgets: [
      {
        title: 'Distance',
        layout: { x: 0, y: 0, w: 3, h: 3 },
        query: daily('trips', onTrips(sum('distanceKm', 'Distance'))),
        view: { kind: 'spark', field: 'distanceKm' },
      },
      {
        title: 'Trips',
        layout: { x: 3, y: 0, w: 3, h: 3 },
        query: daily('trips', onTrips(count('unitId', 'Trips', 'trips'))),
        view: { kind: 'spark', field: 'trips' },
      },
      {
        title: 'Driving',
        layout: { x: 6, y: 0, w: 3, h: 3 },
        query: daily('trips', onTrips(sum('durationMin', 'Driving'))),
        view: { kind: 'spark', field: 'durationMin' },
      },
      {
        title: 'Idling',
        layout: { x: 9, y: 0, w: 3, h: 3 },
        query: daily('trips', idling('Idling')),
        view: { kind: 'spark', field: 'idleMin' },
      },
      {
        title: 'Distance per day',
        layout: { x: 0, y: 3, w: 6, h: 4 },
        query: {
          source: 'trips',
          groupBy: perDay,
          metrics: [onTrips(sum('distanceKm', 'Distance'))],
          sort: byDay,
        },
        view: { kind: 'column', field: 'distanceKm' },
      },
      {
        title: 'Distance by unit',
        layout: { x: 6, y: 3, w: 6, h: 4 },
        query: {
          source: 'trips',
          groupBy: [{ field: 'unit' }],
          metrics: [onTrips(sum('distanceKm', 'Distance'))],
          sort: [{ by: 'distanceKm', dir: 'desc' }],
        },
        view: { kind: 'bar', field: 'distanceKm' },
      },
      {
        title: 'Every unit',
        layout: { x: 0, y: 7, w: 12, h: 4 },
        query: {
          source: 'trips',
          groupBy: [{ field: 'unit' }],
          metrics: [
            onTrips(sum('distanceKm', 'Distance')),
            onTrips(sum('durationMin', 'Driving')),
            idling('Idling'),
            onTrips(max('maxSpeedKmh', 'Top speed')),
            onTrips(count('unitId', 'Trips', 'trips')),
          ],
        },
        view: { kind: 'table' },
      },
    ],
  },
  {
    id: 'idle-time',
    group: 'driving',
    name: 'Where the time goes',
    about: 'A month of idling against driving, by unit and by day.',
    days: 30,
    widgets: [
      {
        title: 'Idling',
        layout: { x: 0, y: 0, w: 4, h: 3 },
        query: daily('trips', idling('Idling')),
        view: { kind: 'spark', field: 'idleMin' },
      },
      {
        title: 'Driving',
        layout: { x: 4, y: 0, w: 4, h: 3 },
        query: daily('trips', onTrips(sum('durationMin', 'Driving'))),
        view: { kind: 'spark', field: 'durationMin' },
      },
      {
        title: 'Trips',
        layout: { x: 8, y: 0, w: 4, h: 3 },
        query: daily('trips', onTrips(count('unitId', 'Trips', 'trips'))),
        view: { kind: 'spark', field: 'trips' },
      },
      {
        title: 'Driving and idling per day',
        layout: { x: 0, y: 3, w: 8, h: 4 },
        query: {
          source: 'trips',
          groupBy: perDayByKind,
          metrics: [sum('durationMin', 'Minutes')],
          sort: byDay,
        },
        view: { kind: 'area', field: 'durationMin' },
      },
      {
        title: 'Idling, day by day',
        layout: { x: 8, y: 3, w: 4, h: 4 },
        query: {
          source: 'trips',
          groupBy: perDay,
          metrics: [idling('Idling')],
          sort: byDay,
        },
        view: { kind: 'calendar', field: 'idleMin' },
      },
      {
        title: 'Idling by unit',
        layout: { x: 0, y: 7, w: 6, h: 4 },
        query: {
          source: 'trips',
          groupBy: [{ field: 'unit' }],
          metrics: [idling('Idling')],
          sort: [{ by: 'idleMin', dir: 'desc' }],
        },
        view: { kind: 'bar', field: 'idleMin' },
      },
      {
        title: 'Driving against idling',
        layout: { x: 6, y: 7, w: 6, h: 4 },
        query: {
          source: 'trips',
          groupBy: [{ field: 'unit' }],
          metrics: [
            onTrips(sum('durationMin', 'Driving')),
            idling('Idling'),
            onTrips(sum('distanceKm', 'Distance')),
          ],
          dense: true,
        },
        view: { kind: 'table' },
      },
    ],
  },
];
