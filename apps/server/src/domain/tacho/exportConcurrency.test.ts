// A tachograph export asks for the sizes of many files before it writes the first byte: those
// asks go out a bounded number at a time, and the archive still lists the files in period order.
import { expect, it } from 'vitest';

const ports = await import('../../ports/index.js');
const { db } = await import('../../db/client.js');
const { tachoFile } = await import('../../db/schema.js');
const { tachoExport } = await import('./export.js');

it('asks for sizes with bounded concurrency and keeps the order of the files', async () => {
  const count = 64;
  const day = (offset: number) =>
    new Date(Date.UTC(2020, 0, 1 + offset)).toISOString().slice(0, 10);
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `export-concurrency-${i}`,
    kind: 'card' as const,
    sha256: `export-concurrency-sha-${i}`,
    storageKey: `key-${i}`,
    size: 1,
    source: 'upload' as const,
    receivedAt: new Date('2020-12-31T00:00:00.000Z'),
    downloadedAt: new Date('2020-12-31T00:00:00.000Z'),
    firstDay: day(i),
    lastDay: day(i),
    completeness: 'full' as const,
    cardType: 'driver' as const,
    signature: 'valid' as const,
    verifier: 'test',
    cardNumber: `C${String(i).padStart(3, '0')}`,
  }));
  await db.insert(tachoFile).values(rows);

  let active = 0;
  let max = 0;
  const mediaPort = ports.deps().media;
  const original = mediaPort.size;
  mediaPort.size = async (key) => {
    active += 1;
    max = Math.max(max, active);
    await new Promise((done) => setTimeout(done, 10));
    active -= 1;
    return 100 + Number(key.slice(4));
  };
  try {
    const made = await tachoExport({ from: '2020-01-01', to: '2020-12-31' });
    expect('entries' in made).toBe(true);
    if (!('entries' in made)) return;
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(16);
    const files = made.entries.filter((entry) => entry.name.endsWith('.ddd'));
    expect(files.map((entry) => entry.name)).toEqual(
      rows.map((row) => `C_${row.cardNumber}_20201231_0000.ddd`),
    );
    expect(files.map((entry) => entry.size)).toEqual(rows.map((_, i) => 100 + i));
  } finally {
    mediaPort.size = original;
  }
});
