// Seeds from #453 whose live and whole-history intervals were tabulated before the fix. The exact
// rows are fixed here so a change to either path is visible in the diff.
import { expect, it } from 'vitest';
import { runStream, type StoredInterval } from './threads.fixture.js';

const ramp = (type: string, begin: number, end: number): StoredInterval => ({
  type,
  begin,
  end,
});

const seed2200037: StoredInterval[] = [
  ramp('alarm', 0, 25),
  ramp('alarm', 1190, 1810),
  ramp('alarm', 2440, 3400),
  ramp('speed', 30, 30),
  ramp('speed', 1090, 1160),
  ramp('speed', 2210, 2210),
  ramp('speed', 3400, 3400),
  ramp('temperature', 160, 1280),
  ramp('temperature', 2210, 2950),
  { type: 'trip', begin: 1090, end: 1190, km: 0.89 },
];

const seed777042minimal: StoredInterval[] = [
  ramp('alarm', 660, 660),
  ramp('alarm', 1260, 1260),
  ramp('alarm', 1395, 1405),
  ramp('alarm', 2140, 2140),
  ramp('alarm', 2325, 2325),
  ramp('temperature', 1260, 1405),
];

const seed6200001: StoredInterval[] = [
  ramp('temperature', 0, 70),
  ramp('temperature', 515, 585),
  ramp('temperature', 800, 820),
  ramp('temperature', 990, 990),
  ramp('temperature', 1240, 1240),
  ramp('temperature', 1640, 1705),
  ramp('temperature', 1845, 1845),
  ramp('temperature', 2240, 2345),
  ramp('temperature', 2545, 2645),
];

it('seed 2200037 stores its live intervals exactly as its whole recompute', async () => {
  const { live, recompute, unseenStarts } = await runStream(2200037, 'drawn', 'steady');
  expect(recompute).toEqual(seed2200037);
  expect(live).toEqual(seed2200037);
  expect(unseenStarts, 'episodes whose start was never written').toEqual([]);
}, 30_000);

it('seed 777042 keeps its short alarm episodes over batches 4, 5, 7 and 8', async () => {
  const { live, recompute, unseenStarts } = await runStream(
    777042,
    'drawn',
    'steady',
    [4, 5, 7, 8],
  );
  expect(recompute).toEqual(seed777042minimal);
  expect(live).toEqual(seed777042minimal);
  expect(unseenStarts, 'episodes whose start was never written').toEqual([]);
}, 30_000);

it('seed 6200001 stores its first temperature episode live as its whole recompute does', async () => {
  const { live, recompute, unseenStarts } = await runStream(6200001, 'drawn', 'steady');
  expect(recompute).toEqual(seed6200001);
  expect(live).toEqual(seed6200001);
  expect(unseenStarts, 'episodes whose start was never written').toEqual([]);
}, 30_000);
