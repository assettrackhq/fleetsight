// A camera's day of traffic is counted per organisation: the one it reported under before a move
// keeps its row, and the one it moved to starts its own instead of failing the batch.
import type { IngestBatch } from '@fleetsight-core/contract';
import { expect, it } from 'vitest';

const ports = await import('../../ports/index.js');
ports.install({ ...ports.deps(), org: undefined });

const { db } = await import('../../db/client.js');
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const { dataUsage, organization } = await import('../../db/schema.js');
const { apply } = await import('./ingest.js');

await acrossOrgs(() =>
  db.insert(organization).values([
    { id: 'u-before', name: 'Before' },
    { id: 'u-after', name: 'After' },
  ]),
);

const usage = (bytes: number) =>
  apply({
    gateway: 't',
    sentAt: new Date().toISOString(),
    usage: [{ ident: 'moved-cam', day: '2026-05-04', bytes }],
  } as unknown as IngestBatch);

it('keeps a row per organisation when a camera moves during the day', async () => {
  await withOrg('u-before', () => usage(100));
  await withOrg('u-after', () => usage(250));
  await withOrg('u-after', () => usage(300));

  const rows = await acrossOrgs(() => db.select().from(dataUsage));
  expect(
    rows
      .filter((r) => r.ident === 'moved-cam')
      .map((r) => [r.orgId, r.bytes])
      .sort(),
  ).toEqual([
    ['u-after', 300],
    ['u-before', 100],
  ]);
});
