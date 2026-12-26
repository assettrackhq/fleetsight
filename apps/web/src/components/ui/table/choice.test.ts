// Pins how a column choice is kept and read back: a column added after the choice takes its default,
// an old comma list still reads, and a choice of none survives a reload.
import { describe, expect, it } from 'vitest';
import { CHOICE, chose, chosenOf, withAbsent } from './choice';

// Telemetry's table as it is now: Latitude, Longitude and Alarms on by default, the device id off.
const KEYS = ['at', 'unit.ident', 'lat', 'lon', 'alarms', 'speed', 'param.fuel.volume'];
const on = (k: string) => k !== 'unit.ident';
const reload = (raw: string) => CHOICE.decode(CHOICE.encode(CHOICE.decode(raw)));

describe('a choice saved with the columns it met', () => {
  it('shows a column added since when it is on by default, and not when it is off', () => {
    const saved = chose(null, ['speed'], ['at', 'speed', 'param.fuel.volume']);
    expect(chosenOf(saved, [...KEYS, 'new.off'], (k) => on(k) && k !== 'new.off')).toEqual([
      'speed',
      'lat',
      'lon',
      'alarms',
    ]);
  });

  it('keeps a column hidden once it was met, even after it was gone from the data a while', () => {
    const first = chose(null, ['speed'], KEYS);
    // A day without the fuel parameter: the choice is saved again without it among the columns.
    const later = chose(first, ['speed', 'lat'], ['at', 'speed', 'lat']);
    expect(chosenOf(later, KEYS, on)).toEqual(['speed', 'lat']);
  });

  it('survives a reload, the empty choice included', () => {
    const none = CHOICE.decode(CHOICE.encode(chose(null, [], KEYS)));
    expect(none).toEqual({ shown: [], seen: KEYS });
    expect(chosenOf(none ?? { shown: [], seen: null }, KEYS, on)).toEqual([]);
  });
});

describe('an old comma list', () => {
  it('shows the default-on columns it does not list and keeps default-off ones off', () => {
    const old = reload('speed,param.fuel.volume');
    expect(old).toEqual({ shown: ['speed', 'param.fuel.volume'], seen: null });
    expect(chosenOf(old ?? { shown: [], seen: null }, KEYS, on)).toEqual([
      'speed',
      'param.fuel.volume',
      'at',
      'lat',
      'lon',
      'alarms',
    ]);
  });

  it('keeps an old choice of none empty', () => {
    const old = reload(',');
    expect(chosenOf(old ?? { shown: [], seen: null }, KEYS, on)).toEqual([]);
  });

  it('is rewritten with what it met on the next choice', () => {
    expect(chose(reload('speed'), ['speed', 'lat'], KEYS)).toEqual({
      shown: ['speed', 'lat'],
      seen: ['speed', ...KEYS.filter((k) => k !== 'speed')],
    });
  });
});

it('reads nothing saved, or a broken value, as no choice: the defaults', () => {
  expect(CHOICE.decode('')).toBeNull();
  expect(CHOICE.decode('{"shown":1}')).toBeNull();
  expect(CHOICE.decode('{oops')).toBeNull();
  expect(chosenOf({ shown: [], seen: [] }, KEYS, on)).toEqual(KEYS.filter(on));
});

it('keeps the columns left out for now through a new choice', () => {
  expect(withAbsent(['what'], ['what', 'footage', 'place'], ['footage'])).toEqual([
    'what',
    'footage',
  ]);
  expect(withAbsent(['what'], ['what', 'place'], ['footage'])).toEqual(['what']);
});
