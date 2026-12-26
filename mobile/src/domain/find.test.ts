import { expect, it } from 'vitest';
import { around } from './find';

it('takes the same number of seconds either side of the moment', () => {
  expect(around('2026-07-01T10:00:00Z', 30)).toEqual({
    from: '2026-07-01T09:59:30.000Z',
    to: '2026-07-01T10:00:30.000Z',
  });
});

it('crosses midnight and reads an offset', () => {
  expect(around('2026-07-01T00:00:10+02:00', 60)).toEqual({
    from: '2026-06-30T21:59:10.000Z',
    to: '2026-06-30T22:01:10.000Z',
  });
});
