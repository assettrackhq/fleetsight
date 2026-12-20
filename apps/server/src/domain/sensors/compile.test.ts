import type { SensorDef } from '@fleetsight/contract';
import { describe, expect, it } from 'vitest';
import { compileSet } from './compile.js';
import { withDefaults } from './defaults.js';
import { usesPrev } from './evaluate.js';

const def = (d: Partial<SensorDef> & { id: string; name: string }) =>
  withDefaults({ type: 'custom', formula: '0', ...d });

describe('compileSet', () => {
  it('orders a set so a sensor comes after what it reads', () => {
    const set = compileSet([
      def({ id: 'a', name: 'A', formula: '$[B] + 1' }),
      def({ id: 'b', name: 'B', formula: 'ain.0' }),
    ]);
    expect('error' in set ? set.error : set.order.map((d) => d.id)).toEqual(['b', 'a']);
  });
  it.each([
    [
      [def({ id: 'a', name: 'A', formula: '$[B]' }), def({ id: 'b', name: 'B', formula: '$[A]' })],
      'A depends on itself',
    ],
    [
      [
        def({ id: 'a', name: 'A', formula: 'ain.0', validator: { sensorId: 'b', mode: 'gate' } }),
        def({ id: 'b', name: 'B', formula: '$[A]' }),
      ],
      'A depends on itself',
    ],
    [[def({ id: 'a', name: 'A', formula: '$[Nope] + 1' })], 'A: no sensor named Nope on this unit'],
    [[def({ id: 'a', name: 'A', formula: 'bitt(ain.0, 1)' })], 'A: Unknown function bitt()'],
    [
      [
        def({ id: 'a', name: 'A', type: 'ignition', formula: '1' }),
        def({ id: 'b', name: 'B', type: 'ignition', formula: '0' }),
      ],
      'B: this unit already has a sensor of this type',
    ],
    [
      [def({ id: 'a', name: 'Fuel', formula: '1' }), def({ id: 'b', name: 'fuel', formula: '0' })],
      'fuel: another sensor has this name',
    ],
  ])('refuses a broken set', (defs, error) => expect(compileSet(defs)).toEqual({ error }));
  it('lets a sensor read its own previous value', () => {
    expect(
      'error' in compileSet([def({ id: 'a', name: 'A', formula: '(prev($[A]) ?? 0) + 1' })]),
    ).toBe(false);
  });
  it('names a sensor in the cycle, not one that only reads it', () => {
    expect(
      compileSet([
        def({ id: 'c', name: 'C', formula: '$[A]' }),
        def({ id: 'a', name: 'A', formula: '$[B]' }),
        def({ id: 'b', name: 'B', formula: '$[A]' }),
      ]),
    ).toEqual({ error: 'A depends on itself' });
  });
  it.each([
    ['ain.0', false],
    ['prev(ain.0)', true],
    ['prev($[A]) ?? 0', true],
    ['previous($[A]) ?? 0', true],
  ])('says whether %s reads an earlier message', (formula, out) => {
    const set = compileSet([def({ id: 'a', name: 'A', formula })]);
    expect('error' in set ? set.error : usesPrev(set)).toBe(out);
  });
  it('refuses a sensor validated by itself', () => {
    expect(
      compileSet([
        def({ id: 'a', name: 'A', formula: '1', validator: { sensorId: 'a', mode: 'gate' } }),
      ]),
    ).toEqual({ error: 'A depends on itself' });
  });
  it('finds a sensor whatever case its name is written in', () => {
    const set = compileSet([
      def({ id: 'a', name: 'A', formula: '$[fuel] + 1' }),
      def({ id: 'f', name: 'Fuel', formula: '1' }),
    ]);
    expect('error' in set ? set.error : set.order.map((d) => d.id)).toEqual(['f', 'a']);
  });
  it('finds a sensor whose name has a space in the reference', () => {
    const set = compileSet([
      def({ id: 'a', name: 'A', formula: '$[Fuel level] + 1' }),
      def({ id: 'f', name: 'Fuel level', formula: '1' }),
    ]);
    expect('error' in set ? set.error : set.order.map((d) => d.id)).toEqual(['f', 'a']);
  });
});
