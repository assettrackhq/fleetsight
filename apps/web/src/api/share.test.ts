import { expect, it } from 'vitest';
import { share } from './share';

const fleet = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `u${i}`,
    name: `Van ${i}`,
    status: 'moving',
    channels: [{ id: 1, on: true }],
  }));

it('hands back the previous value when nothing changed', () => {
  const prev = { vehicles: fleet(5) };
  expect(share(prev, structuredClone(prev))).toBe(prev);
});

it('keeps every unit that did not change and replaces the one that did', () => {
  const prev = { vehicles: fleet(1000) };
  const next = structuredClone(prev);
  (next.vehicles[17] as { status: string }).status = 'idle';
  const shared = share(prev, next);
  expect(shared).not.toBe(prev);
  expect(shared.vehicles[17]).toEqual(next.vehicles[17]);
  expect(shared.vehicles[17]?.channels).toBe(prev.vehicles[17]?.channels);
  const kept = shared.vehicles.filter((u, i) => u === prev.vehicles[i]).length;
  expect(kept).toBe(999);
});

it('treats a changed length, a new key and a type change as changes', () => {
  expect(share([1, 2], [1, 2, 3])).toEqual([1, 2, 3]);
  expect(share({ a: 1 }, { a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
  expect(share({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 });
  expect(share([1], { a: 1 })).toEqual({ a: 1 });
  expect(share(null, { a: 1 })).toEqual({ a: 1 });
});
