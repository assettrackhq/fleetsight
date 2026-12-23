import { describe, expect, it } from 'vitest';
import { assertIngestComplete, batchFailure } from './check.js';
import { BASELINE_AT, parseOptions } from './options.js';
import { planOf } from './plan.js';

describe('load options', () => {
  it('defaults to the recorded baseline sizes and reference date', () => {
    const options = parseOptions([]);
    expect(options).toMatchObject({
      units: 12,
      days: 30,
      batches: 120,
      perBatch: 100,
      everyS: 10,
      samples: 12,
      at: Date.parse(BASELINE_AT),
      json: false,
    });
  });

  it('reads the flags pnpm forwards behind --', () => {
    const options = parseOptions([
      '--',
      '--units',
      '4',
      '--days',
      '3',
      '--batches',
      '5',
      '--per',
      '10',
      '--every',
      '2',
      '--samples',
      '2',
      '--at',
      '2026-01-02T03:04:05Z',
      '--json',
    ]);
    expect(options).toMatchObject({
      units: 4,
      days: 3,
      batches: 5,
      perBatch: 10,
      everyS: 2,
      samples: 2,
      at: Date.parse('2026-01-02T03:04:05Z'),
      json: true,
    });
  });

  it('refuses a bad reference date and bad numbers', () => {
    expect(() => parseOptions(['--at', 'not-a-date'])).toThrow(/--at must be an ISO 8601/);
    expect(() => parseOptions(['--units', '0'])).toThrow(/above zero/);
    expect(() => parseOptions(['--units'])).toThrow(/needs a value/);
    expect(() => parseOptions(['--unknown', '1'])).toThrow(/unknown flag/);
  });
});

describe('load plan', () => {
  it('lays the history and replay out behind the reference date', () => {
    const options = parseOptions([]);
    const plan = planOf(options, options.at);
    expect(plan).toMatchObject({
      units: 12,
      days: 30,
      rounds: 1000,
      firstDay: '2026-11-23',
      lastDay: '2026-12-22',
    });
    expect(plan.ingestStart).toBe(options.at - 1000 * 10_000 - 60_000);
    expect(planOf(options, options.at)).toEqual(plan);
  });
});

describe('ingest completion', () => {
  it('accepts only every batch applied and an empty queue', () => {
    expect(() => assertIngestComplete(120, 120, 0)).not.toThrow();
    expect(() => assertIngestComplete(120, 0, 120)).toThrow(/0 of 120 batches applied, 120 left/);
    expect(() => assertIngestComplete(120, 119, 1)).toThrow(/119 of 120 batches applied, 1 left/);
  });

  it('names the queue row when a batch was held back', () => {
    const error = batchFailure(3, 120, [
      { seq: 7, tries: 1, failedAt: null, error: 'constraint failed' },
    ]);
    expect(error.message).toBe(
      'batch 3 of 120 was not applied; seq 7 tries 1, waiting to retry: constraint failed',
    );
    expect(
      batchFailure(2, 2, [{ seq: 2, tries: 12, failedAt: new Date(), error: 'bad row' }]).message,
    ).toBe('batch 2 of 2 was not applied; seq 2 tries 12, set aside: bad row');
  });
});
