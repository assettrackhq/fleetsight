import { byDay, daily, max, perDay, sum } from './kit.js';
import type { Template } from './types.js';

export const SAFETY: Template[] = [
  {
    id: 'safety-week',
    group: 'safety',
    name: 'Safety this week',
    about: 'Every event of the week: how many, of what, and whose.',
    days: 7,
    widgets: [
      {
        title: 'Events',
        layout: { x: 0, y: 0, w: 4, h: 3 },
        query: daily('events', sum('events', 'Events')),
        view: { kind: 'spark', field: 'events' },
      },
      {
        title: 'Worst severity',
        layout: { x: 4, y: 0, w: 4, h: 3 },
        query: { source: 'events', metrics: [max('severity', 'Severity')] },
        view: { kind: 'number', field: 'severity' },
      },
      {
        title: 'Units involved',
        layout: { x: 8, y: 0, w: 4, h: 3 },
        query: {
          source: 'events',
          metrics: [
            { field: 'unitId', agg: 'countDistinct', as: 'units', label: 'Units', align: 'right' },
          ],
        },
        view: { kind: 'number', field: 'units' },
      },
      {
        title: 'What happened, day by day',
        layout: { x: 0, y: 3, w: 8, h: 4 },
        query: {
          source: 'events',
          groupBy: [...perDay, { field: 'type' }],
          metrics: [sum('events', 'Events')],
          sort: byDay,
        },
        view: { kind: 'area', field: 'events' },
      },
      {
        title: 'What happened',
        layout: { x: 8, y: 3, w: 4, h: 4 },
        query: {
          source: 'events',
          groupBy: [{ field: 'type' }],
          metrics: [sum('events', 'Events')],
        },
        view: { kind: 'pie', field: 'events' },
      },
      {
        title: 'Events by unit',
        layout: { x: 0, y: 7, w: 12, h: 3 },
        query: {
          source: 'events',
          groupBy: [{ field: 'unit' }],
          metrics: [sum('events', 'Events')],
          sort: [{ by: 'events', dir: 'desc' }],
        },
        view: { kind: 'bar', field: 'events' },
      },
    ],
  },
  {
    id: 'harsh-driving',
    group: 'safety',
    name: 'Harsh driving',
    about: 'A month of braking, acceleration and cornering, unit by unit.',
    days: 30,
    widgets: [
      {
        title: 'Harsh events by unit',
        layout: { x: 0, y: 0, w: 6, h: 4 },
        query: {
          source: 'events',
          filter: [{ field: 'type', op: 'contains', value: 'harsh' }],
          groupBy: [{ field: 'unit' }],
          metrics: [sum('events', 'Events')],
        },
        view: { kind: 'bar', field: 'events' },
      },
      {
        title: 'Which kind',
        layout: { x: 6, y: 0, w: 6, h: 4 },
        query: {
          source: 'events',
          filter: [{ field: 'type', op: 'contains', value: 'harsh' }],
          groupBy: [{ field: 'type' }],
          metrics: [sum('events', 'Events')],
        },
        view: { kind: 'pie', field: 'events' },
      },
      {
        title: 'Harsh days',
        layout: { x: 0, y: 4, w: 4, h: 4 },
        query: {
          source: 'events',
          filter: [{ field: 'type', op: 'contains', value: 'harsh' }],
          groupBy: perDay,
          metrics: [sum('events', 'Events')],
          sort: byDay,
        },
        view: { kind: 'calendar', field: 'events' },
      },
      {
        title: 'Unit by kind',
        layout: { x: 4, y: 4, w: 8, h: 4 },
        query: {
          source: 'events',
          filter: [{ field: 'type', op: 'contains', value: 'harsh' }],
          groupBy: [{ field: 'unit' }, { field: 'type' }],
          metrics: [
            sum('events', 'Events'),
            { field: 'severity', agg: 'avg', as: 'severity', label: 'Severity', align: 'right' },
          ],
        },
        view: { kind: 'table' },
      },
    ],
  },
];
