import { describe, expect, test } from 'vitest';
import { channelParam, dayParam } from './params';

describe('deep-link parameters', () => {
  const days = ['2026-12-25', '2026-12-24'];
  test('restores a supported local day and writes later choices into links', () => {
    expect(dayParam('2026-12-24', days, '2026-12-25')).toBe('2026-12-24');
    expect(dayParam(undefined, days, '2026-12-25')).toBe('2026-12-25');
    expect(dayParam(['2026-12-24', '2026-12-25'], days, '2026-12-25')).toBe('2026-12-25');
  });
  test.each(['2024-01-01', 'not-a-date', '2026-12-25T00:00:00Z'])(
    'rejects %s rather than inventing confidence',
    (day) => {
      expect(dayParam(day, days, '2026-12-25')).toBe('2026-12-25');
    },
  );
  test('replays only an available camera channel', () => {
    expect(channelParam('2', [1, 2])).toBe('2');
    for (const requested of [undefined, '0', '-1', '1.5', 'not-a-number', '3', ['2', '1']]) {
      expect(channelParam(requested, [1, 2])).toBeNull();
    }
  });
});
