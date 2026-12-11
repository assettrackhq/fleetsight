import { count, max, sum } from './kit.js';
import type { Template } from './types.js';

export const FLEET: Template[] = [
  {
    id: 'fleet-now',
    group: 'fleet',
    name: 'The fleet right now',
    about: 'Every unit as it stands: model, odometer and what its camera says.',
    days: 1,
    widgets: [
      {
        title: 'Units',
        layout: { x: 0, y: 0, w: 4, h: 2 },
        query: { source: 'units', metrics: [count('unitId', 'Units', 'units')] },
        view: { kind: 'number', field: 'units' },
      },
      {
        title: 'Odometer',
        layout: { x: 4, y: 0, w: 4, h: 2 },
        query: { source: 'units', metrics: [sum('odometerKm', 'Odometer')] },
        view: { kind: 'number', field: 'odometerKm' },
      },
      {
        title: 'Top speed',
        layout: { x: 8, y: 0, w: 4, h: 2 },
        query: { source: 'units', metrics: [max('speedKmh', 'Speed')] },
        view: { kind: 'number', field: 'speedKmh' },
      },
      {
        title: 'By model',
        layout: { x: 0, y: 2, w: 6, h: 4 },
        query: {
          source: 'units',
          groupBy: [{ field: 'type' }],
          metrics: [count('unitId', 'Units', 'units')],
        },
        view: { kind: 'pie', field: 'units' },
      },
      {
        title: 'Odometer by unit',
        layout: { x: 6, y: 2, w: 6, h: 4 },
        query: {
          source: 'units',
          groupBy: [{ field: 'unit' }],
          metrics: [max('odometerKm', 'Odometer')],
        },
        view: { kind: 'bar', field: 'odometerKm' },
      },
      {
        title: 'Every unit',
        layout: { x: 0, y: 6, w: 12, h: 4 },
        query: {
          source: 'units',
          groupBy: [{ field: 'unit' }],
          metrics: [max('odometerKm', 'Odometer'), max('speedKmh', 'Speed')],
          dense: true,
        },
        view: { kind: 'table' },
      },
    ],
  },
  {
    id: 'odometers',
    group: 'fleet',
    name: 'Odometers',
    about: 'Plate against odometer, highest first — the servicing list.',
    days: 1,
    widgets: [
      {
        title: 'Plate by odometer',
        layout: { x: 0, y: 0, w: 12, h: 4 },
        query: {
          source: 'units',
          groupBy: [{ field: 'unit' }, { field: 'plate' }],
          metrics: [max('odometerKm', 'Odometer')],
          sort: [{ by: 'odometerKm', dir: 'desc' }],
          dense: true,
        },
        view: { kind: 'table' },
      },
      {
        title: 'Odometer by unit',
        layout: { x: 0, y: 4, w: 12, h: 3 },
        query: {
          source: 'units',
          groupBy: [{ field: 'unit' }],
          metrics: [max('odometerKm', 'Odometer')],
          dense: true,
        },
        view: { kind: 'bar', field: 'odometerKm' },
      },
    ],
  },
];
