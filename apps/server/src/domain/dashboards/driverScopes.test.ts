import type { ReportTemplate } from '@routly/contract';
import { expect, it } from 'vitest';
import { expandStoredDriverSpec, hasDriverScope } from './driverScopes.js';

const DENIAL = { error: 'Driver selection needs drivers.read.', forbidden: true };

it('recognises every way a report can read or expose personal driver fields', async () => {
  const fields = ['driverId', 'driverName', 'driverGroupId', 'driverGroup'];
  const templates: ReportTemplate[] = fields.flatMap((field) => [
    { source: 'trips', groupBy: [{ field }] },
    { source: 'events', columns: [field] },
    { source: 'trips', metrics: [{ field, agg: 'countDistinct' }] },
    { source: 'events', sort: [{ by: field }] },
    { source: 'events', filter: [{ any: [{ field, op: '=', value: 'a driver' }] }] },
    {
      source: 'events',
      metrics: [
        { field: 'events', agg: 'sum', where: [{ all: [{ field, op: '=', value: 'a driver' }] }] },
      ],
    },
  ]);
  expect(templates).toHaveLength(24);
  for (const template of templates) {
    expect(hasDriverScope(template)).toBe(true);
    expect(await denials(template)).toEqual(DENIAL);
  }
});

async function denials(template: ReportTemplate) {
  const viewer = await expandStoredDriverSpec(template, 'viewer');
  const key = await expandStoredDriverSpec(template, undefined);
  expect(viewer).toEqual(key);
  return viewer;
}

it('recognises legacy groupings and every mixed filter branch', () => {
  for (const field of ['driverId', 'driverName', 'driverGroupId', 'driverGroup', 'driver']) {
    expect(hasDriverScope({ source: 'trips', groupBy: [field] })).toBe(true);
    expect(
      hasDriverScope({
        source: 'events',
        filter: [
          {
            all: [{ field: 'unitId', op: '!=', value: '__none__' }],
            any: [{ field: field === 'driver' ? 'driverId' : field, op: '!=', value: '__none__' }],
          },
        ],
      }),
    ).toBe(true);
  }
});

it('inspects branches under a raw leaf and inside a filtered measure', () => {
  const leaf = { field: 'unitId', op: '=', value: '__none__' };
  const all = [{ field: 'driverId', op: '=', value: 'd1' }];
  const any = [{ field: 'driverName', op: '=', value: 'A driver' }];
  expect(hasDriverScope({ source: 'events', filter: [{ ...leaf, all }] })).toBe(true);
  expect(
    hasDriverScope({
      source: 'events',
      metrics: [{ field: 'events', agg: 'sum', where: [{ ...leaf, any }] }],
    }),
  ).toBe(true);
});

it('leaves an ordinary question on its unchanged expansion path', async () => {
  const template = {
    source: 'events',
    groupBy: [{ field: 'day' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  };
  expect(hasDriverScope(template)).toBe(false);
  expect(hasDriverScope({ ...template, groupBy: ['unit'] })).toBe(false);
  await expect(expandStoredDriverSpec(template, 'viewer')).resolves.toEqual({ template });
  await expect(expandStoredDriverSpec(template, undefined)).resolves.toEqual({ template });
});
