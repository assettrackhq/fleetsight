import { afterEach, describe, expect, it } from 'vitest';
import { setMeasurement } from '@/format';
import { toCsv } from '@/lib/csv';
import { csvLines, fieldsOf, inView, type Point } from './fields';
import { PARAM } from './params';

const unit = {
  ident: '865432107',
  name: 'Van "7"',
  protocol: 'jt808' as const,
  expectedProtocol: null,
};
const items = [
  { key: 'speed', label: 'Speed', unit: 'km/h', param: false, text: false },
  { key: 'ignition', label: 'Ignition', unit: '', param: false, text: false },
  { key: `${PARAM}din1`, label: 'din1', unit: '', param: true, text: false },
  { key: `${PARAM}driver`, label: 'driver', unit: '', param: true, text: true },
];
const point = (at: string, over: Partial<Point> = {}): Point => ({
  at,
  position: { latitude: 52.123456, longitude: 4.5 },
  values: { speed: 1234.5, ignition: 1, [`${PARAM}din1`]: 0 },
  params: { din1: false, driver: '=cmd|x, "boss"' },
  alarms: [],
  ...over,
});
const fields = fieldsOf(unit, items, ['ignition', `${PARAM}din1`]);

describe('a message without a fix', () => {
  it('shows a dash for latitude and longitude but writes an empty cell', () => {
    const field = (key: string) => fields.find((f) => f.key === key);
    const bare = point('2026-12-09T07:51:37.000Z', { position: null });
    expect(field('lat')?.show(bare)).toBe('—');
    expect(field('lon')?.show(bare)).toBe('—');
    expect(field('lat')?.raw(bare)).toBe('');
    expect(field('lon')?.raw(bare)).toBe('');
  });
});

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

describe('the telemetry file', () => {
  it('writes Time, the device id and the picked columns in the table order', () => {
    const [head] = csvLines(fields, ['speed', 'lat', `${PARAM}driver`], []);
    expect(head).toEqual(['Time', 'Device ID', 'Latitude', 'Speed, km/h', 'driver']);
  });

  it('names the person’s unit in the header and writes its converted values', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'f' });
    const fields = fieldsOf(unit, items, ['ignition']);
    const at = '2026-12-09T07:51:37.000Z';
    const [head, row] = csvLines(fields, ['speed'], [point(at, { values: { speed: 100 } })]);
    expect(head).toEqual(['Time', 'Device ID', 'Speed, mph']);
    expect(row?.[2]).toBeCloseTo(62.137119, 5);
    expect(fields.find((f) => f.key === 'speed')?.show(point(at, { values: { speed: 100 } }))).toBe(
      '62.1',
    );
  });

  it('writes raw values: plain numbers, on/off as 1/0, nothing as empty', () => {
    const at = '2026-12-09T07:51:37.000Z';
    const picked = ['unit.name', 'lon', 'speed', 'ignition', `${PARAM}din1`, 'alarms'];
    const [, row] = csvLines(fields, picked, [point(at, { alarms: ['sos', 'tilt'] })]);
    expect(row).toEqual([at, '865432107', 'Van "7"', 4.5, 'sos, tilt', 1234.5, 1, 0]);
    const [, bare] = csvLines(fields, ['speed'], [point(at, { values: {} })]);
    expect(bare).toEqual([at, '865432107', '']);
  });

  it('has no alarms column for a protocol without an alarm word', () => {
    const tracker = fieldsOf({ ...unit, protocol: 'teltonika' }, items, []);
    expect(tracker.some((f) => f.key === 'alarms')).toBe(false);
    expect(fieldsOf({ ...unit, protocol: null }, items, []).some((f) => f.key === 'alarms')).toBe(
      true,
    );
  });

  it('quotes every cell, doubles quotes and defuses formulas', () => {
    const lines = csvLines(
      fields,
      ['unit.name', `${PARAM}driver`],
      [point('2026-12-09T07:51:37Z')],
    );
    expect(toCsv(lines).split('\n')).toEqual([
      '"Time","Device ID","Unit","driver"',
      '"2026-12-09T07:51:37Z","865432107","Van ""7""","\'=cmd|x, ""boss"""',
    ]);
    expect(toCsv([[-1.5, 1234567.25]])).toBe('"-1.5","1234567.25"');
  });

  it('holds every message in the view, newest first', () => {
    const points = ['2026-12-09T07:00:00Z', '2026-12-09T08:00:00Z', '2026-12-09T09:00:00Z'].map(
      (at) => point(at),
    );
    const from = Date.parse('2026-12-09T07:30:00Z');
    const to = Date.parse('2026-12-09T09:00:00Z');
    expect(inView(points, from, to).map((p) => p.at)).toEqual([
      '2026-12-09T09:00:00Z',
      '2026-12-09T08:00:00Z',
    ]);
  });
});
