import { expect, it } from 'vitest';
import { groupNear } from './overlap';

it('joins points within reach of a group and keeps the rest apart, in order', () => {
  const at = (item: string, x: number, y: number) => ({ item, x, y });
  const groups = groupNear([at('a', 0, 0), at('b', 100, 0), at('c', 10, 5), at('d', 0, 30)], 20);
  expect(groups).toEqual([['a', 'c'], ['b'], ['d']]);
});

it('joins a point near any member, not only the first', () => {
  const at = (item: string, x: number) => ({ item, x, y: 0 });
  expect(groupNear([at('a', 0), at('b', 15), at('c', 30)], 20)).toEqual([['a', 'b', 'c']]);
});

function scan<T>(points: { item: T; x: number; y: number }[], reach: number): T[][] {
  const groups: { item: T; x: number; y: number }[][] = [];
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.abs(a.x - b.x) < reach && Math.abs(a.y - b.y) < reach;
  for (const p of points) {
    const found = groups.find((g) => g.some((q) => near(p, q)));
    if (found) found.push(p);
    else groups.push([p]);
  }
  return groups.map((g) => g.map((p) => p.item));
}

function fleet(n: number, side: number) {
  let seed = 7;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
  return Array.from({ length: n }, (_, i) => ({ item: i, x: next() * side, y: next() * side }));
}

it('agrees with the first-fit scan on dense, sparse and chained layouts', () => {
  for (const [n, side, reach] of [
    [300, 400, 38],
    [300, 4000, 38],
    [500, 200, 19],
    [200, 1500, 0.75 * 38],
  ] as const) {
    const points = fleet(n, side);
    expect(groupNear(points, reach)).toEqual(scan(points, reach));
  }
});

it('treats a reach of nothing as every point alone', () => {
  const at = (item: string, x: number) => ({ item, x, y: 0 });
  expect(groupNear([at('a', 0), at('b', 0)], 0)).toEqual([['a'], ['b']]);
});
