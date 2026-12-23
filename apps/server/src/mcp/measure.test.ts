import type { Measurement } from '@routly/contract';
import { expect, it } from 'vitest';
import type { Seen } from './measure.js';
import { inputFor } from './measureInput.js';
import { specOut } from './measureReport.js';

const MPH: Measurement = { speed: 'mph', distance: 'mi', volume: 'gal', temperature: 'f' };
const KM_PER_MILE = 1.609344;

type Condition = { field: string; op: string; value: unknown };
type FilterNode = Condition | { all: FilterNode[]; any?: FilterNode[] };
type Spec = {
  source: string;
  filter: FilterNode[];
  metrics?: { field: string; agg: string; where: FilterNode[] }[];
};
type Converted = { spec: Spec };

const condition = (node: FilterNode): Condition => node as Condition;
const branch = (node: FilterNode): { all: FilterNode[]; any: FilterNode[] } =>
  node as { all: FilterNode[]; any: FilterNode[] };

it('leaves non-measured units unchanged in report filters both ways', () => {
  const cases = [
    ['media', 'durationSec'],
    ['media', 'dataBytes'],
    ['health', 'onlineHours'],
    ['health', 'windowHours'],
  ] as const;
  for (const [source, field] of cases) {
    const spec: Spec = { source, filter: [{ field, op: '>=', value: 60 }] };
    const converted = inputFor('save_report', { spec }, MPH) as unknown as Converted;
    expect(condition(converted.spec.filter[0]!).value).toBe(60);
    const seen: Seen = new Set();
    const output = specOut(spec, MPH, seen) as Spec;
    expect(condition(output.filter[0]!).value).toBe(60);
    expect([...seen]).toEqual([]);
  }
});

it('leaves non-measured units unchanged in metric where filters both ways', () => {
  const spec: Spec = {
    source: 'media',
    filter: [],
    metrics: [
      {
        field: 'durationSec',
        agg: 'max',
        where: [{ field: 'durationSec', op: '>=', value: 60 }],
      },
    ],
  };
  const converted = inputFor('save_report', { spec }, MPH) as unknown as Converted;
  expect(condition(converted.spec.metrics![0]!.where[0]!).value).toBe(60);
  const seen: Seen = new Set();
  const output = specOut(spec, MPH, seen) as Spec;
  expect(condition(output.metrics![0]!.where[0]!).value).toBe(60);
  expect([...seen]).toEqual([]);
});

it('converts both all and any branches of one filter node', () => {
  const filter = [
    {
      all: [{ field: 'severity', op: '>=', value: 1 }],
      any: [{ field: 'speedKmh', op: '>=', value: 60 }],
    },
  ];
  const inputSpec: Spec = { source: 'events', filter };
  const converted = inputFor('save_report', { spec: inputSpec }, MPH) as unknown as Converted;
  const inputNode = branch(converted.spec.filter[0]!);
  expect(inputNode.all).toEqual([{ field: 'severity', op: '>=', value: 1 }]);
  expect(condition(inputNode.any[0]!).value).toBeCloseTo(60 * KM_PER_MILE, 10);
  expect(condition(inputNode.any[0]!).value).not.toBe(60);

  const outputSpec: Spec = {
    source: 'events',
    filter: [
      {
        all: [{ field: 'severity', op: '>=', value: 1 }],
        any: [{ field: 'speedKmh', op: '>=', value: 60 * KM_PER_MILE }],
      },
    ],
  };
  const seen: Seen = new Set();
  const output = specOut(outputSpec, MPH, seen) as Spec;
  const outputNode = branch(output.filter[0]!);
  expect(outputNode.all).toEqual([{ field: 'severity', op: '>=', value: 1 }]);
  expect(condition(outputNode.any[0]!).value).toBeCloseTo(60, 10);
  expect([...seen]).toEqual(['speed']);
});

it('still converts a plain speed filter both ways', () => {
  const inputSpec: Spec = {
    source: 'events',
    filter: [{ field: 'speedKmh', op: '>=', value: 60 }],
  };
  const converted = inputFor('save_report', { spec: inputSpec }, MPH) as unknown as Converted;
  expect(condition(converted.spec.filter[0]!).value).toBeCloseTo(60 * KM_PER_MILE, 10);
  const outputSpec: Spec = {
    source: 'events',
    filter: [{ field: 'speedKmh', op: '>=', value: 60 * KM_PER_MILE }],
  };
  const seen: Seen = new Set();
  const output = specOut(outputSpec, MPH, seen) as Spec;
  expect(condition(output.filter[0]!).value).toBeCloseTo(60, 10);
  expect([...seen]).toEqual(['speed']);
});
