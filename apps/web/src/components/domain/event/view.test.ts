import { describe, expect, it } from 'vitest';
import { hasFootage } from './sections';
import { originOf } from './view';

describe('hasFootage', () => {
  it('counts a ready clip or photo and a clip still arriving as footage', () => {
    expect(hasFootage([{ kind: 'clip', status: 'ready' }])).toBe(true);
    expect(hasFootage([{ kind: 'photo', status: 'ready' }])).toBe(true);
    expect(hasFootage([{ kind: 'clip', status: 'pending' }])).toBe(true);
  });

  it('does not count a gone file, an audio file or a pending photo as footage', () => {
    expect(hasFootage([])).toBe(false);
    expect(hasFootage([{ kind: 'clip', status: 'gone' }])).toBe(false);
    expect(hasFootage([{ kind: 'audio', status: 'ready' }])).toBe(false);
    expect(hasFootage([{ kind: 'photo', status: 'pending' }])).toBe(false);
  });
});

describe('originOf', () => {
  it('names the requesting actor on a footage request and the recorder on a live one', () => {
    expect(originOf({ type: 'live_recording', detail: { by: 'Ada' } }, 'Truck 1')).toEqual({
      kind: 'live',
      name: 'Ada',
    });
    expect(originOf({ type: 'footage_request', detail: { by: 'Ada' } }, 'Truck 1')).toEqual({
      kind: 'requested',
      name: 'Ada',
    });
  });

  it('falls back to someone without an actor, and to the vehicle or camera for a reported event', () => {
    expect(originOf({ type: 'footage_request', detail: {} }, 'Truck 1').name).not.toBe('');
    expect(originOf({ type: 'alarm' }, 'Truck 1')).toEqual({ kind: 'reported', name: 'Truck 1' });
    expect(originOf({ type: 'alarm' }, null)).toEqual({
      kind: 'reported',
      name: 'The camera',
    });
  });
});
