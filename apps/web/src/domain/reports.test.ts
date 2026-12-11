import { describe, expect, it } from 'vitest';
import { unitGroups, units } from '@/mock/fixtures';
import { runReport } from '@/mock/reports';
import { ofDay } from './period';
import { runBody, runDays } from './reports';

const period = { from: '2026-03-01T00:00:00', to: '2026-03-07T23:59:59' };

describe('runBody', () => {
  it('sends a kept template by id and one being built as its spec, over the period’s days', () => {
    expect(runBody('trips', period, { unitIds: [] })).toEqual({
      reportId: 'trips',
      from: '2026-03-01',
      to: '2026-03-07',
      unitIds: [],
    });
    const spec = { source: 'units', columns: ['unit'] };
    expect(runBody(spec, period, { unitIds: ['v1'], groupIds: ['g1'] })).toMatchObject({
      spec,
      unitIds: ['v1'],
      groupIds: ['g1'],
    });
  });
});

describe('the demo’s runs', () => {
  const names = (ids: string[]) => units.filter((u) => ids.includes(u.id)).map((u) => u.name);
  const ran = (body: Parameters<typeof runReport>[0]) => {
    const answer = runReport(body);
    if ('error' in answer) throw new Error(answer.error);
    return answer;
  };

  it('reads a group as its members, and lists a row per unit for a grouped starter', () => {
    const one = ran({ ...runBody('utilization', period, { unitIds: [], groupIds: ['g2'] }) });
    expect(one.columns[0]?.key).toBe('unit');
    expect(one.rows.map((row) => row.unit).sort()).toEqual(
      names(unitGroups.find((g) => g.id === 'g2')?.unitIds ?? []).sort(),
    );
    expect(one.totals?.unit).toBe('Total');
  });

  it('lays out a listing starter over the units asked, and refuses an id it does not keep', () => {
    const trips = ran(runBody('trips', period, { unitIds: ['v1'] }));
    expect(new Set(trips.rows.map((row) => row.unit))).toEqual(new Set(names(['v1'])));
    expect(trips.columns.map((c) => c.key)).toContain('distanceKm');
    expect(runReport(runBody('nope', period, { unitIds: [] }))).toHaveProperty('error');
  });

  it('groups by time when the template does', () => {
    const weekly = ran(runBody('sr1', period, { unitIds: [] }));
    expect(weekly.columns.map((c) => c.key)).toEqual(['day', 'type', 'events']);
    expect(weekly.rows.length).toBeGreaterThan(0);
  });
});

describe('runDays', () => {
  it('turns a period of instants into days, and all time into a dated window', () => {
    expect(runDays({ from: ofDay('2026-12-01').from, to: ofDay('2026-12-07').to })).toEqual({
      from: '2026-12-01',
      to: '2026-12-07',
    });
    expect(runDays({ from: '', to: '' }).from).toBe('2000-01-01');
    expect(runDays({ from: '', to: '' }).to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
