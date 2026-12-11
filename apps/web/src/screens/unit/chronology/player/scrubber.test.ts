import { expect, test } from 'vitest';
import { profilePath } from './scrubber';

test('the speed profile spans the bar and closes on its floor', () => {
  const d = profilePath(
    [
      { at: 0, v: 0 },
      { at: 50, v: 100 },
      { at: 100, v: 50 },
    ],
    { from: 0, to: 100 },
  );
  expect(d.startsWith('M0.0,100L0.0,100.0')).toBe(true);
  expect(d).toContain('L500.0,15.0');
  expect(d.endsWith('L1000.0,100Z')).toBe(true);
  expect(profilePath([], { from: 0, to: 1 })).toBe('');
});
