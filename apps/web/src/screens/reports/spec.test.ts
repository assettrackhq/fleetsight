import { describe, expect, it } from 'vitest';
import type { SpecField } from '@/api';
import {
  columnsOf,
  groupingOf,
  runnable,
  startOf,
  withAgg,
  withColumns,
  withGrouping,
} from './spec';

const fields: SpecField[] = [
  { key: 'unit', label: 'Unit', kind: 'attr', shape: 'text' },
  { key: 'unitId', label: 'Unit id', kind: 'dimension', shape: 'text' },
  { key: 'unitGroup', label: 'Unit group', kind: 'dimension', shape: 'text' },
  { key: 'day', label: 'Day', kind: 'dimension', shape: 'text' },
  { key: 'kind', label: 'Kind', kind: 'dimension', shape: 'text' },
  { key: 'began', label: 'Began', kind: 'measure', shape: 'stamp' },
  { key: 'distanceKm', label: 'Distance', kind: 'measure', shape: 'num1' },
  { key: 'maxSpeedKmh', label: 'Top speed', kind: 'measure', shape: 'int', additive: false },
];

describe('withGrouping', () => {
  const trips = startOf('trips', fields);

  it('turns picked measures into metrics under a unit grouping, and keeps the unit first', () => {
    const next = withGrouping(
      withColumns(trips, ['unit', 'distanceKm', 'maxSpeedKmh'], fields),
      'unitId',
      fields,
    );
    expect(next.groupBy).toEqual([{ field: 'unitId' }]);
    expect(next.columns).toEqual(['unit', 'distanceKm', 'maxSpeedKmh']);
    expect(next.metrics).toEqual([
      { field: 'distanceKm', agg: 'sum' },
      { field: 'maxSpeedKmh', agg: 'max' },
    ]);
  });

  it('drops the unit under a unit group, and a sort on a column that went', () => {
    const next = withGrouping(trips, 'unitGroup', fields);
    expect(next.columns?.[0]).toBe('unitGroup');
    expect(next.columns).not.toContain('unit');
    expect(next.sort?.every((s) => next.columns?.includes(s.by)) ?? true).toBe(true);
  });

  it('counts rows when no measure is left to show', () => {
    const next = withGrouping(withColumns(trips, ['unit'], fields), 'kind', fields);
    expect(next.columns).toEqual(['kind', 'rows']);
    expect(next.metrics?.[0]).toMatchObject({ agg: 'count', as: 'rows' });
  });

  it('reads week as the day at that granularity, and back to rows as the fields', () => {
    const week = withGrouping(withColumns(trips, ['distanceKm'], fields), 'week', fields);
    expect(groupingOf(week)).toBe('week');
    const back = withGrouping(week, 'none', fields);
    expect(back.groupBy).toBeUndefined();
    expect(back.metrics).toBeUndefined();
    expect(back.columns).toEqual(['day', 'distanceKm']);
  });
});

describe('a grouping by place', () => {
  const events: SpecField[] = [
    ...fields.filter((f) => f.kind !== 'measure'),
    { key: 'type', label: 'Type', kind: 'dimension', shape: 'text' },
    { key: 'place', label: 'Place', kind: 'dimension', shape: 'text' },
    { key: 'events', label: 'Events', kind: 'measure', shape: 'int' },
  ];
  const typed = { field: 'type', op: '=', value: 'speeding' };
  const listed = { ...startOf('events', events), filter: [typed] };
  const placed = { field: 'place', op: '!=', value: 'No position' };
  const places = withGrouping(listed, 'place', events);

  it('starts as the ten densest, and takes its filter, order and limit back after', () => {
    expect(places).toMatchObject({
      groupBy: [{ field: 'place' }],
      columns: ['place', 'events'],
      metrics: [{ field: 'events', agg: 'sum' }],
      filter: [typed, placed],
      sort: [{ by: 'events', dir: 'desc' }],
      limit: 10,
    });
    for (const grouping of ['type', 'day', 'none']) {
      const next = withGrouping(places, grouping, events);
      expect(next.filter).toEqual([typed]);
      expect(next.sort).toBeUndefined();
      expect(next.limit).toBeUndefined();
    }
  });

  it('leaves the conditions a person wrote on the place', () => {
    const none = { ...placed, op: '=' };
    const byType = withGrouping({ ...listed, filter: [none] }, 'type', events);
    expect(byType.filter).toEqual([none]);
    expect(withGrouping({ ...byType, filter: [placed] }, 'day', events).filter).toEqual([placed]);
    const through = withGrouping({ ...listed, filter: [none, placed] }, 'place', events);
    expect(withGrouping(through, 'type', events).filter).toEqual([none, placed]);
  });

  it('keeps an order and a limit a person changed under it', () => {
    const own = { ...places, sort: [{ by: 'events', dir: 'asc' as const }], limit: 50 };
    expect(withGrouping(own, 'type', events)).toMatchObject({ sort: own.sort, limit: 50 });
  });

  it('keeps an order a person picked that a later change makes look like its own', () => {
    const most = withAgg(withGrouping(listed, 'type', events), 'events', 'max');
    const picked = [{ by: 'events', dir: 'desc' as const }];
    const summed = withAgg(
      { ...withGrouping(most, 'place', events), sort: picked },
      'events',
      'sum',
    );
    expect(withGrouping(summed, 'type', events).sort).toEqual(picked);
  });

  it('ranks by the count of events when the events column is their maximum', () => {
    const most = withAgg(withGrouping(listed, 'type', events), 'events', 'max');
    const next = withGrouping(most, 'place', events);
    expect(next.sort).toEqual([{ by: 'rows', dir: 'desc' }]);
    expect(next.columns).toEqual(['place', 'events', 'rows']);
    expect(next.metrics).toMatchObject([
      { field: 'events', agg: 'max' },
      { agg: 'count', as: 'rows' },
    ]);
  });
});

describe('columnsOf', () => {
  it('offers every field but the scope keys ungrouped, and metrics with a count grouped', () => {
    expect(columnsOf(startOf('trips', fields), fields).map((c) => c.key)).not.toContain('unitId');
    const grouped = withGrouping(startOf('trips', fields), 'day', fields);
    expect(columnsOf(grouped, fields).map((c) => c.key)).toEqual(
      expect.arrayContaining(['day', 'distanceKm', 'rows']),
    );
  });
});

it('leaves a condition still being typed out of a run', () => {
  const spec = { source: 'trips', filter: [{ field: 'kind', op: '=', value: '' }] };
  expect(runnable(spec).filter).toBeUndefined();
});
