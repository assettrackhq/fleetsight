import { expect, it } from 'vitest';
import { reportSpec, reportTemplate } from './reports.js';

const nested = {
  source: 'events',
  filter: [
    { field: 'type', op: '=', value: 'harsh_brake' },
    {
      all: [
        {
          any: [
            { field: 'severity', op: '>=', value: 2 },
            { field: 'type', op: '=', value: 'overspeed' },
          ],
        },
        { field: 'unitId', op: 'in', value: ['a', 'b'] },
      ],
    },
  ],
  metrics: [
    {
      field: 'events',
      agg: 'sum',
      where: [
        {
          any: [
            { field: 'type', op: '=', value: 'fatigue' },
            { all: [{ field: 'severity', op: '>', value: 1 }] },
          ],
        },
      ],
    },
  ],
};

it('accepts a nested all/any condition tree in a template, a spec and a metric', () => {
  expect(reportTemplate.parse(nested)).toEqual(nested);
  expect(
    reportSpec.parse({ ...nested, window: { from: '2026-03-01', to: '2026-03-02' } }),
  ).toMatchObject({ ...nested, window: { from: '2026-03-01', to: '2026-03-02' } });
});

it('refuses a branch that is empty or mixes all and any', () => {
  expect(reportTemplate.safeParse({ source: 'events', filter: [{ all: [] }] }).success).toBe(false);
  expect(reportTemplate.safeParse({ source: 'events', filter: [{ any: [] }] }).success).toBe(false);
  expect(
    reportTemplate.safeParse({
      source: 'events',
      filter: [
        {
          all: [{ field: 'type', op: '=', value: 'x' }],
          any: [{ field: 'type', op: '=', value: 'y' }],
        },
      ],
    }).success,
  ).toBe(false);
  expect(
    reportTemplate.safeParse({
      source: 'events',
      filter: [{ field: 'type', op: '=', value: 'x', all: [] }],
    }).success,
  ).toBe(false);
});
