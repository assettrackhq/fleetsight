import type { SensorBody } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import { keepsFormula, latestWins, previewOf } from './preview';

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
    asked[1]?.reject(new ApiError(400, 'unexpected +'));
    expect(await first).toBeNull();
    expect(await second).toEqual({ refused: 'unexpected +' });
  });

  it('is never asked for a role that may not write, a system sensor, or no formula', () => {
    const body: SensorBody = { name: 'Door', type: 'customDigital', formula: 'door.lock.status' };
    expect(previewOf(true, body)).toEqual(body);
    expect(previewOf(false, body)).toBeNull();
    expect(previewOf(true, { ...body, formula: '  ' })).toBeNull();
    expect(previewOf(true, { ...body, type: 'system' as SensorBody['type'] })).toBeNull();
  });
});

describe('a refusal and a failure', () => {
  it('reads only a 400 as the server refusing the formula; anything else is a failure', async () => {
    const ask = (e: Error) => latestWins((_: string) => Promise.reject(e))('x');
    expect(await ask(new ApiError(400, 'bad'))).toEqual({ refused: 'bad' });
    expect(await ask(new ApiError(503, 'down'))).toEqual({ failed: true });
    expect(await ask(new ApiError(403, 'no'))).toEqual({ failed: true });
    expect(await ask(new TypeError('Failed to fetch'))).toEqual({ failed: true });
  });
});

describe('keeping the formula on screen', () => {
  const answer = (formula: string, error: string | null) => ({ formula, points: null, error });
  it('keeps a changed formula the server has not refused, answered or not', () => {
    expect(keepsFormula('a + 1', 'a', null)).toBe(true);
    expect(keepsFormula('a + 1', 'a', answer('a + 1', null))).toBe(true);
    expect(keepsFormula('a + 1', 'a', answer('a', 'older refusal'))).toBe(true);
  });
  it('keeps nothing unchanged, empty, or refused as it stands', () => {
    expect(keepsFormula('a', 'a', null)).toBe(false);
    expect(keepsFormula('  ', 'a', null)).toBe(false);
    expect(keepsFormula('a +', 'a', answer('a +', 'unexpected end'))).toBe(false);
  });
});
