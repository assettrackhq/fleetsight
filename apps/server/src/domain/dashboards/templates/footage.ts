import { byDay, daily, perDay, sum } from './kit.js';
import type { Template } from './types.js';

export const FOOTAGE: Template[] = [
  {
    id: 'footage-week',
    group: 'footage',
    name: 'Footage this week',
    about: 'Clips, their length and the data behind them, by day and by source.',
    days: 7,
    widgets: [
      {
        title: 'Clips',
        layout: { x: 0, y: 0, w: 4, h: 3 },
        query: daily('media', sum('clips', 'Clips')),
        view: { kind: 'spark', field: 'clips' },
      },
      {
        title: 'Length',
        layout: { x: 4, y: 0, w: 4, h: 3 },
        query: daily('media', sum('durationSec', 'Length')),
        view: { kind: 'spark', field: 'durationSec' },
      },
      {
        title: 'Data',
        layout: { x: 8, y: 0, w: 4, h: 3 },
        query: daily('media', sum('dataBytes', 'Data')),
        view: { kind: 'spark', field: 'dataBytes' },
      },
      {
        title: 'Clips per day, by source',
        layout: { x: 0, y: 3, w: 8, h: 4 },
        query: {
          source: 'media',
          groupBy: [...perDay, { field: 'source' }],
          metrics: [sum('clips', 'Clips')],
          sort: byDay,
        },
        view: { kind: 'stack', field: 'clips' },
      },
      {
        title: 'Where it came from',
        layout: { x: 8, y: 3, w: 4, h: 4 },
        query: {
          source: 'media',
          groupBy: [{ field: 'source' }],
          metrics: [sum('clips', 'Clips')],
        },
        view: { kind: 'pie', field: 'clips' },
      },
      {
        title: 'By unit',
        layout: { x: 0, y: 7, w: 12, h: 4 },
        query: {
          source: 'media',
          groupBy: [{ field: 'unit' }],
          metrics: [sum('clips', 'Clips'), sum('durationSec', 'Length'), sum('dataBytes', 'Data')],
        },
        view: { kind: 'table' },
      },
    ],
  },
  {
    id: 'storage-month',
    group: 'footage',
    name: 'What the month is holding',
    about: 'A month of media by kind and state, and the units behind the bytes.',
    days: 30,
    widgets: [
      {
        title: 'By kind',
        layout: { x: 0, y: 0, w: 6, h: 4 },
        query: {
          source: 'media',
          groupBy: [{ field: 'type' }],
          metrics: [sum('clips', 'Clips')],
        },
        view: { kind: 'pie', field: 'clips' },
      },
      {
        title: 'Data by unit',
        layout: { x: 6, y: 0, w: 6, h: 4 },
        query: {
          source: 'media',
          groupBy: [{ field: 'unit' }],
          metrics: [sum('dataBytes', 'Data')],
          sort: [{ by: 'dataBytes', dir: 'desc' }],
        },
        view: { kind: 'bar', field: 'dataBytes' },
      },
      {
        title: 'Data, day by day',
        layout: { x: 0, y: 4, w: 4, h: 4 },
        query: {
          source: 'media',
          groupBy: perDay,
          metrics: [sum('dataBytes', 'Data')],
          sort: byDay,
        },
        view: { kind: 'calendar', field: 'dataBytes' },
      },
      {
        title: 'Kind by state',
        layout: { x: 4, y: 4, w: 8, h: 4 },
        query: {
          source: 'media',
          groupBy: [{ field: 'type' }, { field: 'status' }],
          metrics: [sum('clips', 'Clips'), sum('dataBytes', 'Data')],
        },
        view: { kind: 'table' },
      },
    ],
  },
];
