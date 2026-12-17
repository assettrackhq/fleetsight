import { describe, expect, it } from 'vitest';
import type { EventRow, Trip } from '@/api';
import { legsOf, type Narrow, narrowLegs, onlyKinds } from './list';

const trip = (id: string, begin: string, end: string) =>
  ({ id, begin: `2026-12-03T${begin}Z`, end: `2026-12-03T${end}Z` }) as Trip;
const event = (id: string, at: string) =>
  ({ id, occurredAt: `2026-12-03T${at}Z` }) as EventRow['event'];

describe('legsOf', () => {
  it('nests each event under the trip or stop it happened in, newest first', () => {
    const legs = legsOf(
      [trip('b', '10:00:00', '11:00:00'), trip('a', '07:00:00', '08:00:00')],
      [event('early', '06:00:00'), event('drive', '07:30:00'), event('park', '09:00:00')],
    );
    expect(legs.map((l) => [l.kind, l.events.map((e) => e.id)])).toEqual([
      ['trip', []],
      ['stop', ['park']],
      ['trip', ['drive']],
      ['stop', ['early']],
    ]);
  });

  it('reads events the API gives newest first oldest first inside a leg', () => {
    const legs = legsOf(
      [trip('a', '07:00:00', '08:00:00')],
      [
        event('late', '07:40:00'),
        event('mid', '07:20:00'),
        event('s2', '05:30:00'),
        event('s1', '05:00:00'),
      ],
    );
    expect(legs.map((l) => [l.kind, l.at, l.events.map((e) => e.id)])).toEqual([
      ['trip', '2026-12-03T07:00:00Z', ['mid', 'late']],
      ['stop', '2026-12-03T05:00:00Z', ['s1', 's2']],
    ]);
  });

  it('puts an event at a trip start in the trip and one at its end in the stop after', () => {
    const legs = legsOf(
      [trip('a', '07:00:00', '08:00:00'), trip('b', '09:00:00', '10:00:00')],
      [event('begin', '07:00:00'), event('end', '08:00:00')],
    );
    expect(legs.map((l) => [l.kind, l.events.map((e) => e.id)])).toEqual([
      ['trip', []],
      ['stop', ['end']],
      ['trip', ['begin']],
    ]);
  });

  it('gives overlapping trips no stop between them and each event once', () => {
    const legs = legsOf(
      [trip('a', '07:00:00', '08:30:00'), trip('b', '08:00:00', '09:00:00')],
      [event('both', '08:15:00')],
    );
    expect(legs.map((l) => [l.kind, l.events.map((e) => e.id)])).toEqual([
      ['trip', ['both']],
      ['trip', []],
    ]);
  });

  it('shows a stop after the last trip only when something happened in it', () => {
    expect(legsOf([trip('a', '07:00:00', '08:00:00')], []).map((l) => l.kind)).toEqual(['trip']);
    const late = legsOf([trip('a', '07:00:00', '08:00:00')], [event('x', '20:00:00')]);
    expect(late[0]).toMatchObject({ kind: 'stop', until: null, ongoing: false });
  });

  it('ends the first stop at the first trip and marks its start unknown', () => {
    const legs = legsOf(
      [trip('a', '07:00:00', '08:00:00')],
      [event('early', '05:00:00'), event('also', '06:00:00')],
    );
    expect(legs.at(-1)).toMatchObject({
      kind: 'stop',
      at: '2026-12-03T05:00:00Z',
      fromKnown: false,
      until: '2026-12-03T07:00:00Z',
      key: 'first',
    });
  });

  it('keeps a stop key stable when an earlier event arrives', () => {
    const at = (hm: string) => event('x', hm);
    const first = legsOf([trip('a', '07:00:00', '08:00:00')], [at('06:00:00')]).at(-1);
    const later = legsOf([trip('a', '07:00:00', '08:00:00')], [at('05:00:00')]).at(-1);
    expect(first).toMatchObject({ kind: 'stop', key: 'first' });
    expect(later).toMatchObject({ kind: 'stop', key: 'first' });
  });

  it('keeps an overlapping event with the still-driving trip and stops after its end', () => {
    const legs = legsOf(
      [
        { ...trip('a', '07:00:00', '10:00:00'), endAddress: 'A end' },
        { ...trip('b', '08:00:00', '09:00:00'), endAddress: 'B end' },
        { ...trip('c', '11:00:00', '12:00:00'), endAddress: 'C end' },
      ],
      [event('whileA', '09:30:00'), event('gap', '10:30:00')],
    );
    expect(legs.map((l) => [l.kind, l.events.map((e) => e.id)])).toEqual([
      ['trip', []],
      ['stop', ['gap']],
      ['trip', []],
      ['trip', ['whileA']],
    ]);
    expect(legs[1]).toMatchObject({
      kind: 'stop',
      at: '2026-12-03T10:00:00Z',
      until: '2026-12-03T11:00:00Z',
      place: 'A end',
    });
  });

  it('marks a trailing stop ongoing only while its span holds now, and never invents its end', () => {
    const tripA = trip('a', '07:00:00', '08:00:00');
    const late = [event('x', '20:00:00')];
    const live = legsOf([tripA], late, {
      from: new Date(Date.now() - 86400000).toISOString(),
      to: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(live[0]).toMatchObject({ kind: 'stop', until: null, ongoing: true });
    const past = legsOf([tripA], late, {
      from: '2020-01-01T00:00:00.000Z',
      to: '2020-01-02T23:59:59.999Z',
    });
    expect(past[0]).toMatchObject({
      kind: 'stop',
      until: null,
      ongoing: false,
    });
  });

  it('keeps the open stop under one key when the next trip starts', () => {
    const now = {
      from: new Date(Date.now() - 86400000).toISOString(),
      to: new Date(Date.now() + 86400000).toISOString(),
    };
    const parked = [event('x', '09:00:00')];
    const a = trip('a', '07:00:00', '08:00:00');
    const b = trip('b', '10:00:00', '11:00:00');
    const stop = (trips: Trip[]) =>
      legsOf(trips, parked, now).find((l) => l.kind === 'stop' && l.events.length);
    expect(stop([a])).toMatchObject({ key: `after:${a.begin}`, ongoing: true });
    expect(stop([a, b])).toMatchObject({ key: `after:${a.begin}`, ongoing: false });
    expect(stop([])).toMatchObject({ key: 'first', ongoing: true });
    expect(stop([b])).toMatchObject({ key: 'first', ongoing: false });
  });

  it('keeps a hidden kind only where a shown task sits in it', () => {
    const legs = legsOf(
      [trip('b', '10:00:00', '11:00:00'), trip('a', '07:00:00', '08:00:00')],
      [event('drive', '07:30:00')],
    );
    expect(onlyKinds(legs, ['task']).map((l) => l.kind)).toEqual(['trip']);
    expect(onlyKinds(legs, ['stop']).map((l) => [l.kind, l.events.length])).toEqual([['stop', 0]]);
  });
});

describe('narrowLegs', () => {
  const legs = legsOf(
    [{ ...trip('a', '07:00:00', '08:00:00'), startAddress: 'Depot', endAddress: 'Harbour' }],
    [
      { ...event('x', '07:10:00'), type: 'harsh_brake', assigneeId: 'u1', address: 'Main St' },
      { ...event('y', '07:20:00'), type: 'overspeed', assigneeId: null, address: 'Ring Rd' },
    ] as EventRow['event'][],
  );
  const none: Narrow = { kind: null, type: null, who: null, q: '' };
  const ids = (n: Partial<Narrow>) =>
    narrowLegs(legs, { ...none, ...n }, null).map((l) => [l.kind, l.events.map((e) => e.id)]);

  it('keeps everything when nothing narrows it', () => {
    expect(ids({})).toEqual([['trip', ['x', 'y']]]);
  });

  it('narrows by task type and person, dropping legs without such a task', () => {
    expect(ids({ type: 'overspeed' })).toEqual([['trip', ['y']]]);
    expect(ids({ who: 'u1' })).toEqual([['trip', ['x']]]);
    expect(ids({ type: 'other' })).toEqual([]);
  });

  it('keeps a leg whose place matches whole, or only the tasks that match', () => {
    expect(ids({ q: 'harb' })).toEqual([['trip', ['x', 'y']]]);
    expect(ids({ q: 'ring' })).toEqual([['trip', ['y']]]);
    expect(ids({ q: 'nowhere' })).toEqual([]);
  });

  it('shows one kind', () => {
    expect(ids({ kind: 'trip' })).toEqual([['trip', []]]);
  });
});
