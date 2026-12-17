import { describe, expect, it } from 'vitest';
import { serial } from './serial';

describe('serial', () => {
  it('starts a job only when the one before it has settled, failed or not', async () => {
    const run = serial();
    const log: string[] = [];
    let release = () => {};
    const first = run(async () => {
      await new Promise<void>((done) => {
        release = done;
      });
      log.push('first');
      throw new Error('refused');
    });
    const second = run(async () => {
      log.push('second');
      return 2;
    });
    await Promise.resolve();
    expect(log).toEqual([]);
    release();
    await expect(first).rejects.toThrow('refused');
    await expect(second).resolves.toBe(2);
    expect(log).toEqual(['first', 'second']);
  });
});
