import type { SensorBody } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import { latestWins, previewOf } from './preview';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('the preview', () => {
  it('keeps the newest answer: an older one arriving later is dropped', async () => {
    const asked = new Map<string, ReturnType<typeof deferred<string>>>();
    const ask = latestWins((formula: string) => {
      const one = deferred<string>();
      asked.set(formula, one);
      return one.promise;
    });
    const first = ask('a');
    const second = ask('a + 1');
    asked.get('a + 1')?.resolve('new');
    asked.get('a')?.resolve('old');
    expect(await second).toEqual({ value: 'new' });
    expect(await first).toBeNull();
  });

  it('drops an older refusal too, and says the newest one', async () => {
    const asked: ReturnType<typeof deferred<string>>[] = [];
    const ask = latestWins((_: string) => {
      const one = deferred<string>();
      asked.push(one);
      return one.promise;
    });
    const first = ask('bad +');
    const second = ask('bad + +');
    asked[0]?.reject(new Error('older'));
    asked[1]?.reject(new Error('unexpected +'));
    expect(await first).toBeNull();
    expect(await second).toEqual({ error: 'unexpected +' });
  });

  it('is never asked for a role that may not write, a system sensor, or no formula', () => {
    const body: SensorBody = { name: 'Door', type: 'customDigital', formula: 'door.lock.status' };
    expect(previewOf(true, body)).toEqual(body);
    expect(previewOf(false, body)).toBeNull();
    expect(previewOf(true, { ...body, formula: '  ' })).toBeNull();
    expect(previewOf(true, { ...body, type: 'system' as SensorBody['type'] })).toBeNull();
  });
});
