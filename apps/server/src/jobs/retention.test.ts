// The two tables nothing else bounds: the audit log and the ledger of idempotency receipts.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'fleetsight-'));
const ports = await import('../ports/index.js');
const { diskMedia } = await import('../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(root) });

const { db } = await import('../db/client.js');
const { audit, toolCall } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { DAY_MS, HOUR_MS } = await import('../config/time.js');
const { sweep } = await import('./retention.js');

const auditRow = async (id: string, at: Date) =>
  await db.insert(audit).values({ id, at, action: 'media.download', actorName: 'An Owner' });
const receipt = async (id: string, at: Date) =>
  await db.insert(toolCall).values({ id, at, tool: 'hold_clips', shape: '{}', answer: {} });

it('drops audit rows and receipts past their age and keeps the rest', async () => {
  const now = new Date();
  const old = (ms: number) => new Date(now.getTime() - ms);

  await auditRow('a-old', old((limits.retention.auditDays + 1) * DAY_MS));
  await auditRow('a-kept', old((limits.retention.auditDays - 1) * DAY_MS));
  await receipt('r-old', old((limits.retention.receiptHours + 1) * HOUR_MS));
  await receipt('r-kept', old((limits.retention.receiptHours - 1) * HOUR_MS));

  const done = await sweep(now);
  expect(done.auditRows).toBe(1);
  expect(done.receipts).toBe(1);
  expect((await db.select().from(audit)).map((r) => r.id)).toEqual(['a-kept']);
  expect((await db.select().from(toolCall)).map((r) => r.id)).toEqual(['r-kept']);
});
