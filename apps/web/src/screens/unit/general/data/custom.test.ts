import { describe, expect, it } from 'vitest';
import type { SpecField } from '@/api';
import { m } from '@/paraglide/messages.js';
import { askOf, build, carriedOf, countOf, freeOf, START, shown } from './custom-panel';

const f = (
  key: string,
  kind: SpecField['kind'],
  shape: SpecField['shape'] = 'text',
): SpecField => ({
  key,
  label: key[0]?.toUpperCase() + key.slice(1),
  kind,
  shape,
});

const TRIPS: SpecField[] = [
  f('unit', 'attr'),
  f('unitId', 'dimension'),
  f('unitGroup', 'dimension'),
  f('day', 'dimension'),
  f('kind', 'dimension'),
  f('began', 'measure', 'stamp'),
  f('distanceKm', 'measure', 'num1'),
  f('durationMin', 'measure', 'min'),
];
const EVENTS: SpecField[] = [
  f('unit', 'attr'),
  f('unitId', 'dimension'),
  f('unitGroup', 'dimension'),
  f('day', 'dimension'),
  f('type', 'dimension'),
  f('status', 'dimension'),
  f('severity', 'measure', 'int'),
];
const UNITS: SpecField[] = [f('unit', 'attr'), f('unitId', 'dimension'), f('plate', 'dimension')];

describe('the chart question', () => {
  it('reads back what it builds', () => {
    const ask = askOf(START);
    expect(ask).toMatchObject({ source: 'trips', agg: 'sum', field: 'distanceKm', group: 'none' });
    expect(askOf(build(ask, TRIPS))).toEqual(ask);
  });

  it('groups by a real type field, not by unit group', () => {
    expect(build({ ...askOf(START), group: 'type' }, EVENTS).query?.groupBy).toEqual([
      { field: 'type' },
    ]);
    expect(build({ ...askOf(START), group: 'type' }, TRIPS).query?.groupBy).toBeUndefined();
    expect(build({ ...askOf(START), group: 'day' }, TRIPS).query?.sort).toEqual([
      { by: 'day', dir: 'asc' },
    ]);
    expect(build({ ...askOf(START), group: 'day' }, UNITS).query?.groupBy).toBeUndefined();
  });

  it('counts by unitId, and counts when the source has no measure', () => {
    const count = build({ ...askOf(START), agg: 'count' }, TRIPS);
    expect(count.query?.metrics).toEqual([
      { field: 'unitId', agg: 'count', as: 'rows', label: 'Count', align: 'right' },
    ]);
    expect(count.view.field).toBe('rows');
    const none = build(
      { source: 'units', agg: 'sum', field: '', group: 'none', filter: [] },
      UNITS,
    );
    expect(none.query?.metrics?.[0]?.agg).toBe('count');
  });

  it('falls to the first non-stamp measure when the field is not one', () => {
    const w = build({ ...askOf(START), agg: 'avg', field: 'began' }, TRIPS);
    expect(w.query?.metrics?.[0]).toMatchObject({ field: 'distanceKm', agg: 'avg' });
  });

  it('never offers the unit as a filter, nor its groups on a one-unit card', () => {
    expect(freeOf(TRIPS).map((x) => x.key)).not.toContain('unitId');
    expect(freeOf(TRIPS).map((x) => x.key)).toContain('unitGroup');
    expect(freeOf(TRIPS, true).map((x) => x.key)).not.toContain('unitId');
    expect(freeOf(TRIPS, true).map((x) => x.key)).not.toContain('unitGroup');
  });

  it('keeps a count card title and label while only its filter changes', () => {
    const tasks = countOf('Tasks', 'events', 'tasks');
    const filtered = build(
      { ...askOf(tasks), filter: [{ field: 'status', op: '=', value: 'new' }] },
      EVENTS,
      tasks,
    );
    expect(filtered.title).toBe('Tasks');
    expect(filtered.query?.metrics?.[0]?.label).toBe('tasks');
    const measured = build({ ...askOf(tasks), agg: 'sum', field: 'severity' }, EVENTS, tasks);
    expect(measured.query?.metrics?.[0]?.label).toBe('Severity');
    expect(measured.title).not.toBe('Tasks');
  });

  it('labels distance and the zone visit and stop sources', () => {
    expect(START.query?.metrics?.[0]?.label).toBe(m.common_term_distance());
    const count = { source: 'zoneVisits', agg: 'count', field: '', group: 'none', filter: [] };
    expect(build(count, []).title).toBe(m.unit_term_zone_visits());
    expect(build({ ...count, source: 'stops' }, []).title).toBe(m.unit_term_stops());
  });

  it("keeps a trips preset's own condition out of the panel", () => {
    expect(carriedOf(START)).toBe(1);
    expect(carriedOf({ ...START, query: { ...START.query!, filter: [] } })).toBe(0);
  });
});

describe('shown', () => {
  it('maps Show to the view and runs a chart along time', () => {
    const bars = shown(START, 'bars');
    expect(bars.view).toEqual({ kind: 'bar', field: 'distanceKm' });
    expect(bars.query?.groupBy).toEqual([{ field: 'day' }]);
    expect(shown(START, 'line', 'month').query?.groupBy).toEqual([
      { field: 'day', granularity: 'month' },
    ]);
    expect(shown(START, 'number').query?.groupBy).toBeUndefined();
  });

  it('leaves out a condition still empty', () => {
    const typing = build(
      { ...askOf(START), filter: [{ field: 'kind', op: '=', value: '' }] },
      TRIPS,
    );
    expect(shown(typing, 'number').query?.filter).toEqual([]);
  });
});
