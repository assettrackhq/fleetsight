import { DEVICE_FAULTS, DIGITAL_TYPES, SENSOR_TYPES, type SensorDef } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import { compileSet } from './compile.js';
import { withDefaults } from './defaults.js';
import { evaluateAlong, readingOf } from './evaluate.js';

const def = (d: Partial<SensorDef> & { id: string; name: string }) =>
  withDefaults({ type: 'custom', formula: '0', ...d });

const ok = (defs: SensorDef[]) => {
  const set = compileSet(defs);
  if ('error' in set) throw new Error(set.error);
  return set;
};

let minute = 0;
const inp = (params: Record<string, number | string | boolean>, keys: string[] | null = null) => ({
  at: new Date(Date.UTC(2026, 11, 1, 0, minute++)),
  params,
  keys: keys && new Set(keys),
});

describe('evaluateAlong', () => {
  it('reads a comparison with a value not available as not available', () => {
    const set = ok(
      ['a != 0', 'a == 0', 'a != b', 'a < 1', 'if(a == 0, 2, 3)'].map((formula, i) =>
        def({ id: `c${i}`, name: `C${i}`, formula }),
      ),
    );
    const ids = set.order.map((d) => d.id);
    const [absent, zero, four] = evaluateAlong(set, [inp({}), inp({ a: 0 }), inp({ a: 4, b: 4 })]);
    expect(ids.map((id) => absent?.get(id))).toEqual([null, null, null, null, 3]);
    expect(ids.map((id) => zero?.get(id))).toEqual([0, 1, null, 1, 2]);
    expect(ids.map((id) => four?.get(id))).toEqual([1, 0, 0, 0, 3]);
  });
  it('reads each device fault by its raw name, and none where the message carried none', () => {
    const faults = DEVICE_FAULTS.filter((f) => f.includes('.'));
    const set = ok(
      faults.map((f, i) => def({ id: f, name: `F${i}`, type: 'customDigital', formula: f })),
    );
    for (const sent of faults) {
      const [on, off, absent] = evaluateAlong(set, [
        inp({ [sent]: true }),
        inp({ [sent]: false }),
        inp({}),
      ]);
      for (const f of faults) {
        const own = f === sent;
        expect([on?.get(f), off?.get(f), absent?.get(f)]).toEqual(
          own ? [1, 0, null] : [null, null, null],
        );
      }
    }
  });
  it('counts a parameter only where the message carried it', () => {
    const set = ok([
      def({ id: 'a', name: 'A', formula: 'ain.1 ?? ain.0' }),
      def({ id: 'b', name: 'B', formula: 'ain.1' }),
    ]);
    const [carried, old] = evaluateAlong(set, [
      inp({ 'ain.0': 5, 'ain.1': 7 }, ['ain.0']),
      inp({ 'ain.1': 7 }, null),
    ]);
    expect([carried?.get('a'), carried?.get('b'), old?.get('b')]).toEqual([5, null, 7]);
  });
  it('calibrates past the table, then bounds', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 100 },
    ];
    const set = ok([
      def({ id: 'a', name: 'A', formula: 'ain.0', calibration: pts }),
      def({ id: 'b', name: 'B', formula: 'ain.0', calibration: pts, max: 120 }),
    ]);
    const [m] = evaluateAlong(set, [inp({ 'ain.0': 15 })]);
    expect([m?.get('a'), m?.get('b')]).toEqual([150, null]);
  });
  it.each([
    ['and', 1],
    ['or', 1],
    ['gate', 6],
    ['bitAnd', 2],
    ['bitOr', 7],
    ['add', 9],
    ['sub', 3],
    ['subFrom', -3],
    ['mul', 18],
    ['div', 2],
    ['divInto', 0.5],
    ['fallback', 6],
  ] as const)('validates with %s', (mode, out) => {
    const set = ok([
      def({ id: 'v', name: 'V', formula: 'ain.1' }),
      def({ id: 'a', name: 'A', formula: 'ain.0', validator: { sensorId: 'v', mode } }),
    ]);
    expect(evaluateAlong(set, [inp({ 'ain.0': 6, 'ain.1': 3 })])[0]?.get('a')).toBe(out);
  });
  it('masks flags above 32 bits', () => {
    const set = ok([
      def({ id: 'v', name: 'V', formula: 'ain.1' }),
      def({ id: 'a', name: 'A', formula: 'ain.0', validator: { sensorId: 'v', mode: 'bitAnd' } }),
    ]);
    expect(evaluateAlong(set, [inp({ 'ain.0': 2 ** 40 + 1, 'ain.1': 2 ** 40 })])[0]?.get('a')).toBe(
      2 ** 40,
    );
  });
  it('uses the Use value in logic and leaves the sensor itself not available', () => {
    const set = ok([
      def({ id: 'b', name: 'B', formula: 'ain.1', unavailable: 0 }),
      def({ id: 'a', name: 'A', formula: '$[B] + 1' }),
    ]);
    const [m] = evaluateAlong(set, [inp({}, [])]);
    expect([m?.get('b'), m?.get('a')]).toEqual([null, 1]);
  });
  it('reads prev() at the last message that carried the key', () => {
    const set = ok([def({ id: 'a', name: 'A', formula: 'ain.0 - prev(ain.0)' })]);
    const out = evaluateAlong(set, [
      inp({ 'ain.0': 1 }, ['ain.0']),
      inp({ 'ain.0': 1 }, []),
      inp({ 'ain.0': 3 }, ['ain.0']),
    ]);
    expect(out.map((m) => m.get('a'))).toEqual([null, null, 2]);
  });
  it('writes a reading the way the screens read today', () => {
    const at = new Date('2026-12-01T00:00:00.000Z');
    expect(
      readingOf(
        def({
          id: 'speed',
          name: 'Speed',
          type: 'system',
          unit: 'km/h',
          formula: 'position.speed',
        }),
        57.3,
        at,
      ).value,
    ).toBe('57 km/h');
    expect(
      readingOf(
        def({
          id: 'heading',
          name: 'Heading',
          type: 'system',
          unit: '°',
          formula: 'position.direction',
        }),
        90,
        at,
      ).value,
    ).toBe('90°');
    const odo = def({
      id: 'odometer',
      name: 'Odometer',
      type: 'mileage',
      unit: 'km',
      formula: 'vehicle.mileage',
    });
    expect(readingOf(odo, 12345.67, at).value).toBe('12346 km');
    expect(readingOf(odo, 42.3, at).value).toBe('42 km');
    const ign = readingOf(
      def({
        id: 'ignition',
        name: 'Ignition',
        type: 'ignition',
        formula: 'engine.ignition.status',
        digital: { on: { word: 'On', tone: 'neutral' }, off: { word: 'Off', tone: 'neutral' } },
      }),
      1,
      at,
    );
    expect(ign).toMatchObject({ value: 'On', raw: 1, state: 'On' });
    expect(ign).not.toHaveProperty('tone');
    expect(
      readingOf(def({ id: 's', name: 'Signal', unit: '', formula: 'gsm.signal.level' }), 20, at)
        .value,
    ).toBe('20');
    const temp = def({
      id: 't',
      name: 'T',
      unit: '°C',
      formula: 'ain.0',
      intervals: [
        { from: null, to: -18, word: 'Frozen', tone: 'blue' },
        { from: -18, to: 5, word: 'Cold', tone: 'green' },
        { from: 5, to: null, word: 'Too warm', tone: 'red' },
      ],
    });
    expect(readingOf(temp, 4.56, at)).toMatchObject({
      value: '4.6 °C',
      state: 'Cold',
      tone: 'green',
    });
    expect(readingOf(temp, -18, at)).toMatchObject({ state: 'Cold' });
    expect(readingOf(temp, 5, at)).toMatchObject({ state: 'Too warm', tone: 'red' });
    expect(readingOf(temp, null, null)).toMatchObject({
      value: 'N/A',
      at: null,
      raw: null,
      state: null,
    });
    expect(readingOf(temp, null, null)).not.toHaveProperty('tone');
  });
  it('reads a sensor at the last earlier message where it was available', () => {
    const set = ok([
      def({ id: 'b', name: 'B', formula: 'ain.0' }),
      def({ id: 'a', name: 'A', formula: '$[B] - prev($[B])' }),
    ]);
    const out = evaluateAlong(set, [inp({ 'ain.0': 2 }), inp({}), inp({ 'ain.0': 5 })]);
    expect(out.map((m) => m.get('a'))).toEqual([null, null, 3]);
  });
  it('turns a numeric string into a number for a typed sensor and keeps it for custom', () => {
    const set = ok([
      def({ id: 'f', name: 'F', type: 'fuelLevel', formula: 'ain.0' }),
      def({ id: 'g', name: 'G', type: 'fuelLevel', formula: 'ain.1' }),
      def({ id: 'c', name: 'C', formula: 'ain.0' }),
    ]);
    const [m] = evaluateAlong(set, [inp({ 'ain.0': '12.5', 'ain.1': 'full' })]);
    expect([m?.get('f'), m?.get('g'), m?.get('c')]).toEqual([12.5, null, '12.5']);
  });
  it('reads a digital string as a number first', () => {
    const set = ok([def({ id: 'd', name: 'D', type: 'customDigital', formula: 'ain.0' })]);
    const out = evaluateAlong(set, [
      inp({ 'ain.0': '0' }),
      inp({ 'ain.0': '1' }),
      inp({ 'ain.0': 'on' }),
    ]);
    expect(out.map((m) => m.get('d'))).toEqual([0, 1, 1]);
  });
  it('evaluates and reads every sensor type', () => {
    for (const type of SENSOR_TYPES) {
      const d = def({ id: 'x', name: 'X', type, formula: 'ain.0' });
      const set = ok([d]);
      const input = inp({ 'ain.0': type === 'driver' ? 'D1' : 12 });
      const [m] = evaluateAlong(set, [input]);
      const r = readingOf(set.byId.get('x') ?? d, m?.get('x') ?? null, input.at);
      if (DIGITAL_TYPES.includes(type)) expect(r.value, type).toBe('On');
      else if (type === 'driver') expect(r.value, type).toBe('D1');
      else expect(r.value, type).toBe('12');
    }
  });
  it('gives null where the formula throws', () => {
    const set = ok([def({ id: 'a', name: 'A', formula: 'ain.0' })]);
    // compile() refuses every throw it can see, so one is put in by hand.
    const throws = Object.create(set.formulas.get('a') ?? null, {
      evaluate: {
        value: () => {
          throw new Error('boom');
        },
      },
    });
    set.formulas.set('a', throws);
    expect(evaluateAlong(set, [inp({ 'ain.0': 1 })])[0]?.get('a')).toBeNull();
  });
  it.each(['and', 'or', 'gate', 'bitAnd', 'add', 'div'] as const)(
    'gives null with %s when the validator has no value',
    (mode) => {
      const set = ok([
        def({ id: 'v', name: 'V', formula: 'ain.1' }),
        def({ id: 'a', name: 'A', formula: 'ain.0', validator: { sensorId: 'v', mode } }),
      ]);
      expect(evaluateAlong(set, [inp({ 'ain.0': 6 })])[0]?.get('a')).toBeNull();
    },
  );
});

describe('readingOf', () => {
  it('reads a digital sensor without words as On or Off, never the bare 1 or 0', () => {
    const door = def({ id: 'door', name: 'Door', type: 'customDigital', digital: null });
    const r = readingOf(door, 1, new Date('2026-12-01T00:00:00.000Z'));
    expect([r.value, r.state, r.tone]).toEqual(['On', 'On', undefined]);
    expect(readingOf(door, 0, null).value).toBe('Off');
  });
});
