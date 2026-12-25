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

it('leaves an ordinary question on its unchanged expansion path', async () => {
  const template = {
    source: 'events',
    groupBy: [{ field: 'day' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  };
  expect(hasDriverScope(template)).toBe(false);
  await expect(expandStoredDriverSpec(template, 'viewer')).resolves.toEqual({ template });
  await expect(expandStoredDriverSpec(template, undefined)).resolves.toEqual({ template });
});
