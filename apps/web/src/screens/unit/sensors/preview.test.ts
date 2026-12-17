import type { SensorBody, SensorDef } from '@fleetsight/contract';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import {
  keepsFormula,
  latestWins,
  previewBody,
  previewFor,
  previewOf,
  previewView,
  revertedFormula,
} from './preview';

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
  it('reverts only text still equal to the refused attempt, to the confirmed formula', () => {
    expect(revertedFormula(' b ', 'b', 'a')).toBe('a');
    expect(revertedFormula('c', 'b', 'a')).toBe('c');
  });
});

describe('what the preview is for', () => {
  it('strips a sensor template from the preview body but keeps its id', () => {
    const def: Omit<SensorDef, 'type'> & { type: SensorBody['type'] } = {
      id: 's1',
      name: 'Door',
      type: 'customDigital',
      formula: 'door.lock.status',
      unit: '',
      icon: 'door',
      calibration: [],
      min: null,
      max: null,
      validator: null,
      digital: null,
      intervals: [],
      shown: true,
      unavailable: null,
      channel: null,
      template: { id: 't1', name: 'T' },
    };
    const { template: _template, ...own } = def;
    expect(previewBody(def)).toEqual(own);
    expect(previewBody(def)).not.toHaveProperty('template');
    const body: SensorBody = { name: 'Door', type: 'customDigital', formula: 'x' };
    expect(previewBody(body)).toBe(body);
  });

  it('returns an answer only while it matches the body and unit on screen', () => {
    const state = {
      key: '{"formula":"a"}',
      unitId: 'u1',
      formula: 'a',
      points: [],
      error: null,
    };
    expect(previewView(state, 'u1', '{"formula":"b"}')).toEqual({ answered: null, last: state });
    expect(previewView(state, 'u2', '{"formula":"a"}')).toEqual({ answered: null, last: null });
    expect(previewView(state, 'u1', '')).toEqual({ answered: null, last: null });
    expect(previewFor(state, 'u1', '{"formula":"a"}')).toBe(state);
    expect(previewFor(state, 'u1', '{"formula":"b"}')).toBeNull();
    expect(previewFor(state, 'u2', '{"formula":"a"}')).toBeNull();
    expect(previewFor(null, 'u1', '{"formula":"a"}')).toBeNull();
  });
});
