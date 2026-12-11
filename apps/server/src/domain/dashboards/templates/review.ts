import { byDay, daily, perDay, sum } from './kit.js';
import type { Template } from './types.js';

export const REVIEW: Template[] = [
  {
    id: 'review-backlog',
    group: 'review',
    name: 'The review backlog',
    about: 'A month of events by where they stand, and what nobody has touched.',
    days: 30,
    widgets: [
      {
        title: 'Still open',
        layout: { x: 0, y: 0, w: 4, h: 3 },
        query: daily('events', sum('events', 'Events'), [
          { field: 'status', op: '!=', value: 'done' },
        ]),
        view: { kind: 'spark', field: 'events' },
      },
      {
        title: 'Waiting on somebody',
        layout: { x: 4, y: 0, w: 4, h: 3 },
        query: daily('events', sum('events', 'Events'), [
          { field: 'status', op: '=', value: 'action_needed' },
        ]),
        view: { kind: 'spark', field: 'events' },
      },
      {
        title: 'Closed',
        layout: { x: 8, y: 0, w: 4, h: 3 },
        query: daily('events', sum('events', 'Events'), [
          { field: 'status', op: '=', value: 'done' },
        ]),
        view: { kind: 'spark', field: 'events' },
      },
      {
        title: 'Where they stand, day by day',
        layout: { x: 0, y: 3, w: 8, h: 4 },
        query: {
          source: 'events',
          groupBy: [...perDay, { field: 'status' }],
          metrics: [sum('events', 'Events')],
          sort: byDay,
        },
        view: { kind: 'stack', field: 'events' },
      },
      {
        title: 'Where they stand',
        layout: { x: 8, y: 3, w: 4, h: 4 },
        query: {
          source: 'events',
          groupBy: [{ field: 'status' }],
          metrics: [sum('events', 'Events')],
        },
        view: { kind: 'pie', field: 'events' },
      },
      {
        title: 'Open by unit',
        layout: { x: 0, y: 7, w: 6, h: 4 },
        query: {
          source: 'events',
          filter: [{ field: 'status', op: '!=', value: 'done' }],
          groupBy: [{ field: 'unit' }],
          metrics: [sum('events', 'Events')],
          sort: [{ by: 'events', dir: 'desc' }],
        },
        view: { kind: 'bar', field: 'events' },
      },
      {
        title: 'State by kind',
        layout: { x: 6, y: 7, w: 6, h: 4 },
        query: {
          source: 'events',
          groupBy: [{ field: 'status' }, { field: 'type' }],
          metrics: [sum('events', 'Events')],
        },
        view: { kind: 'table' },
      },
    ],
  },
  {
    id: 'needs-action',
    group: 'review',
    name: 'Waiting on somebody',
    about: 'Only the events marked action needed, by unit and by kind.',
    days: 30,
    widgets: [
      {
        title: 'Waiting',
        layout: { x: 0, y: 0, w: 4, h: 3 },
        query: daily('events', sum('events', 'Events'), [
          { field: 'status', op: '=', value: 'action_needed' },
        ]),
        view: { kind: 'spark', field: 'events' },
      },
      {
        title: 'Average severity',
        layout: { x: 4, y: 0, w: 4, h: 3 },
        query: {
          source: 'events',
          filter: [{ field: 'status', op: '=', value: 'action_needed' }],
          metrics: [
            { field: 'severity', agg: 'avg', as: 'severity', label: 'Severity', align: 'right' },
          ],
        },
        view: { kind: 'number', field: 'severity' },
      },
      {
        title: 'Units waiting',
        layout: { x: 8, y: 0, w: 4, h: 3 },
        query: {
          source: 'events',
          filter: [{ field: 'status', op: '=', value: 'action_needed' }],
          metrics: [
            { field: 'unitId', agg: 'countDistinct', as: 'units', label: 'Units', align: 'right' },
          ],
        },
        view: { kind: 'number', field: 'units' },
      },
      {
        title: 'By unit',
        layout: { x: 0, y: 3, w: 6, h: 4 },
        query: {
          source: 'events',
          filter: [{ field: 'status', op: '=', value: 'action_needed' }],
          groupBy: [{ field: 'unit' }],
          metrics: [sum('events', 'Events')],
        },
        view: { kind: 'bar', field: 'events' },
      },
      {
        title: 'By kind',
        layout: { x: 6, y: 3, w: 6, h: 4 },
        query: {
          source: 'events',
          filter: [{ field: 'status', op: '=', value: 'action_needed' }],
          groupBy: [{ field: 'type' }],
          metrics: [sum('events', 'Events')],
        },
        view: { kind: 'pie', field: 'events' },
      },
      {
        title: 'Unit by kind',
        layout: { x: 0, y: 7, w: 12, h: 4 },
        query: {
          source: 'events',
          filter: [{ field: 'status', op: '=', value: 'action_needed' }],
          groupBy: [{ field: 'unit' }, { field: 'type' }],
          metrics: [sum('events', 'Events')],
        },
        view: { kind: 'table' },
      },
    ],
  },
];
