import type { SensorTemplateEntry } from '@fleetsight-core/contract';
import { expect, it } from 'vitest';
import { templateSensors } from './templates.js';

const entry = (
  id: string,
  name: string,
  formulas: string[],
  type: SensorTemplateEntry['type'] = 'customDigital',
): SensorTemplateEntry => ({
  id,
  name,
  type,
  formulas,
  unit: '',
  calibration: [],
  min: null,
  max: null,
  validator: null,
  icon: 'power',
  digital: null,
  intervals: [],
  shown: true,
  unavailable: null,
  channel: null,
});

const TEMPLATE = {
  id: 'tpl',
  name: 'Bus',
  entries: [
    entry('door', 'Door', ['din.0']),
    entry('belt', 'Seat', ['bit(din.1, 0)', 'bit(din.1, 1)']),
    entry(
      'lens',
      'Lens covered',
      [0, 1, 2].map((c) => `bit(video.obstructed.bitmask, ${c})`),
      'lensCovered',
    ),
  ],
};

it('gives one sensor per formula, in template order, with ids that name the entry', () => {
  const got = templateSensors(TEMPLATE, { detached: [] });
  expect(got.map((s) => [s.id, s.name, s.formula, s.channel])).toEqual([
    ['t.door.1', 'Door', 'din.0', null],
    ['t.belt.1', 'Seat 1', 'bit(din.1, 0)', null],
    ['t.belt.2', 'Seat 2', 'bit(din.1, 1)', null],
    ['t.lens.1', 'Lens covered 1', 'bit(video.obstructed.bitmask, 0)', 1],
    ['t.lens.2', 'Lens covered 2', 'bit(video.obstructed.bitmask, 1)', 2],
    ['t.lens.3', 'Lens covered 3', 'bit(video.obstructed.bitmask, 2)', 3],
  ]);
  expect(new Set(got.map((s) => JSON.stringify(s.template)))).toEqual(
    new Set([JSON.stringify({ id: 'tpl', name: 'Bus' })]),
  );
});

it('leaves out an entry the unit detached', () => {
  const got = templateSensors(TEMPLATE, { detached: ['belt'] });
  expect(got.map((s) => s.id)).toEqual(['t.door.1', 't.lens.1', 't.lens.2', 't.lens.3']);
});

it('gives a lens covered entry of one formula the channel it names, and channel 1 without one', () => {
  const one = (channel: number | null) =>
    templateSensors(
      {
        id: 't',
        name: 'T',
        entries: [
          {
            ...entry('rear', 'Rear', ['bit(video.obstructed.bitmask, 2)'], 'lensCovered'),
            channel,
          },
        ],
      },
      { detached: [] },
    ).map((s) => s.channel);
  expect(one(3)).toEqual([3]);
  expect(one(null)).toEqual([1]);
});
