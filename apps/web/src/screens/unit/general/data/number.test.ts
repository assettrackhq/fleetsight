import { describe, expect, it } from 'vitest';
import type { ReportResult } from '@/api';
import { START } from './custom-panel';
import { configOf } from './index';
import { changeOf, fillDays, runSubject, shownFor } from './number';

describe('the number card', () => {
  it('says the change in whole percent, and nothing over a zero', () => {
    expect(changeOf(133.6, 118.2)).toBe(13);
    expect(changeOf('96', 100)).toBe(-4);
    expect(changeOf(10, 10)).toBe(0);
    expect(changeOf(999, 1000)).toBe(0);
    expect(changeOf(5, 0)).toBeNull();
    expect(changeOf(5, undefined)).toBeNull();
  });

  it('fills missing days with zero for additive measures only', () => {
    const result: ReportResult = {
      columns: [
        { key: 'day', label: 'Day' },
        { key: 'rows', label: 'Count', align: 'right' },
      ],
      rows: [
        { day: '2026-12-01', rows: 2 },
        { day: '2026-12-05', rows: 3 },
      ],
      totals: { rows: 5 },
      ranAt: '',
      credits: [],
    };
    const period = {
      from: new Date(2026, 11, 1).toISOString(),
      to: new Date(2026, 11, 5, 23, 59, 59, 999).toISOString(),
    };
    expect(fillDays(result, 'rows', period, true).rows).toEqual([
      { day: '2026-12-01', rows: 2 },
      { day: '2026-12-02', rows: 0 },
      { day: '2026-12-03', rows: 0 },
      { day: '2026-12-04', rows: 0 },
      { day: '2026-12-05', rows: 3 },
    ]);
    expect(fillDays(result, 'rows', period, false).rows).toEqual(result.rows);
  });

  it('keeps a template card its table and drops a widget stored beside it', () => {
    expect(configOf('report', { reportId: 'trips' })).toMatchObject({
      show: 'table',
      reportId: 'trips',
    });
    expect(configOf('report', { reportId: 'trips' }).widget).toBeUndefined();
    const both = configOf('report', { reportId: 'trips', widget: START, show: 'number' });
    expect(both.show).toBe('table');
    expect(both.widget).toBeUndefined();
  });
});

it("keeps an answer over a new period and never shows another unit's", () => {
  const before = { subject: runSubject(START, { unitIds: ['v1'] }), ran: 'old' };
  expect(shownFor(before, runSubject({ ...START }, { unitIds: ['v1'] }))).toBe('old');
  expect(shownFor(before, runSubject(START, { unitIds: ['v2'] }))).toBeNull();
  expect(shownFor(before, runSubject(START, { unitIds: ['v1'], groupIds: ['g1'] }))).toBeNull();
});
