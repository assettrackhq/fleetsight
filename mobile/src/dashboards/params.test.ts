import { describe, expect, it } from 'vitest';
import type { RanWidget, UnitCard } from '@/api/schema';
import { boardItems, COMPARE_CHOICES, initialParameters, RANGE_CHOICES, runBody } from './params';

const reportCard = (key: string, _order: number, y: number): UnitCard => ({
  key,
  y,
  x: 0,
  w: 6,
  h: 1,
  config: { data: 'report', reportId: 'rep', fields: [], only: {}, show: 'table' },
});

const widget = (id: string, error?: string): RanWidget => ({
  id,
  title: id,
  view: { kind: 'table' },
  error,
});

describe('native dashboard parameters', () => {
  it('uses the current named ranges and never the older report group choices', () => {
    expect(RANGE_CHOICES.map((choice) => choice.value)).toEqual([
      'today',
      'yesterday',
      '7d',
      '30d',
    ]);
    expect(COMPARE_CHOICES.map((choice) => choice.value)).toEqual([
      'off',
      'previous',
      'week',
      'month',
      'custom',
    ]);
  });

  it('defaults to a named range but respects saved custom dates and scope', () => {
    expect(initialParameters(undefined, '2026-07-31')).toEqual({ range: '7d' });
    expect(initialParameters({ from: '2026-07-01', groupBy: 'month' }, '2026-07-31')).toEqual({
      from: '2026-07-01',
      to: '2026-07-31',
      groupBy: 'month',
    });
    expect(initialParameters({ range: 'today', unitIds: ['u'] }, '2026-07-31')).toEqual({
      range: 'today',
      unitIds: ['u'],
    });
  });

  it('serializes the full saved-run scope and a custom comparison', () => {
    expect(
      runBody({
        from: '2026-01-01',
        to: '2026-01-31',
        unitIds: ['u'],
        groupIds: ['g'],
        groupBy: 'month',
        compare: 'custom',
        compareFrom: '2025-01-01',
        compareTo: '2025-01-31',
      }),
    ).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
      unitIds: ['u'],
      groupIds: ['g'],
      groupBy: 'month',
      compare: 'custom',
      compareFrom: '2025-01-01',
      compareTo: '2025-01-31',
    });
  });

  it('sends named ranges by name and replaces legacy dates', () => {
    const body = runBody({ range: '30d', from: '2020-01-01', to: '2020-01-02' });
    expect(body).toEqual({ range: '30d' });
    expect(body).not.toHaveProperty('definition');
  });

  it('omits empty scope and incomplete custom comparison dates', () => {
    expect(runBody({ range: '7d', unitIds: [], groupIds: [], compare: 'previous' })).toEqual({
      range: '7d',
      compare: 'previous',
    });
  });
});

describe('dashboard cards', () => {
  it('keeps card order and lets the phone view drop the twelve-column proportions', () => {
    const first = { ...reportCard('first', 0, 0), w: 12 };
    const second = reportCard('second', 1, 4);
    const items = boardItems([first, second], []);
    expect(items.map((item) => item.key)).toEqual(['first', 'second']);
    expect(items[1]?.card?.w).toBe(6);
  });

  it('matches answers by card id and retains answerless cards for their honest fallback', () => {
    const cards = [reportCard('a', 0, 0), reportCard('b', 1, 4)];
    expect(
      boardItems(cards, [widget('b'), widget('a', 'Outside your units')]).map((item) => ({
        key: item.key,
        error: item.ran?.error,
      })),
    ).toEqual([
      { key: 'a', error: 'Outside your units' },
      { key: 'b', error: undefined },
    ]);
  });

  it('preserves every saved card, including console-only gaps in the run answer', () => {
    const cards = [
      reportCard('first', 0, 0),
      reportCard('console', 1, 3),
      reportCard('last', 2, 6),
    ];
    expect(
      boardItems(cards, [widget('first'), widget('last')]).map((item) => ({
        key: item.key,
        hasAnswer: item.ran !== undefined,
      })),
    ).toEqual([
      { key: 'first', hasAnswer: true },
      { key: 'console', hasAnswer: false },
      { key: 'last', hasAnswer: true },
    ]);
  });
});
