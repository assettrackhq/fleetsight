import { distinct, sum } from './kit.js';
import type { Template } from './types.js';

const unitByDay = [{ field: 'unit' }, { field: 'day', granularity: 'day' }];

export const CAMERAS: Template[] = [
  {
    id: 'camera-health',
    group: 'cameras',
    name: 'Camera health',
    about: 'Every camera day by day, the silent ones first, with what to do about each.',
    days: 7,
    widgets: [
      {
        title: 'Cameras',
        layout: { x: 0, y: 0, w: 3, h: 2 },
        query: { source: 'health', metrics: [distinct('unitId', 'Cameras', 'cameras')] },
        view: { kind: 'number', field: 'cameras' },
      },
      {
        title: 'Online hours',
        layout: { x: 3, y: 0, w: 3, h: 2 },
        query: { source: 'health', metrics: [sum('onlineHours', 'Online hours')] },
        view: { kind: 'number', field: 'onlineHours' },
      },
      {
        title: 'Clips',
        layout: { x: 6, y: 0, w: 3, h: 2 },
        query: { source: 'health', metrics: [sum('clips', 'Clips')] },
        view: { kind: 'number', field: 'clips' },
      },
      {
        title: 'Events',
        layout: { x: 9, y: 0, w: 3, h: 2 },
        query: { source: 'health', metrics: [sum('events', 'Events')] },
        view: { kind: 'number', field: 'events' },
      },
      {
        title: 'Every camera, day by day',
        layout: { x: 0, y: 2, w: 12, h: 9 },
        query: {
          source: 'health',
          groupBy: unitByDay,
          metrics: [sum('onlineHours', 'Online hours')],
          dense: true,
        },
        view: { kind: 'uptime', field: 'onlineHours' },
      },
    ],
  },
  {
    id: 'quiet-cameras',
    group: 'cameras',
    name: 'Cameras that went quiet',
    about: 'The least online first, so a dead camera is the top row.',
    days: 14,
    widgets: [
      {
        title: 'Least online first',
        layout: { x: 0, y: 0, w: 12, h: 4 },
        query: {
          source: 'health',
          groupBy: [{ field: 'unit' }],
          metrics: [
            sum('onlineHours', 'Online hours'),
            sum('windowHours', 'Hours in window'),
            sum('clips', 'Clips'),
          ],
          sort: [{ by: 'onlineHours' }],
          dense: true,
        },
        view: { kind: 'table' },
      },
      {
        title: 'When each one went quiet',
        layout: { x: 0, y: 4, w: 12, h: 5 },
        query: {
          source: 'health',
          groupBy: unitByDay,
          metrics: [sum('onlineHours', 'Online hours')],
          dense: true,
        },
        view: { kind: 'grid', field: 'onlineHours' },
      },
    ],
  },
];
