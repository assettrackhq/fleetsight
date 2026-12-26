import { expect, it } from 'vitest';
import { displacedBy } from './commands.js';

const reboot = (id: string) => ({ id, name: 'reboot' as const, properties: {} });
const output = (id: string, index: number) => ({
  id,
  name: 'output.set' as const,
  properties: { index, on: true },
});
const ids = (done: { replaced: { id: string }[]; dropped: { id: string }[] }) => ({
  replaced: done.replaced.map((one) => one.id),
  dropped: done.dropped.map((one) => one.id),
});

it('takes nothing out while there is room', () => {
  const waiting = [reboot('a'), output('b', 1)];
  expect(ids(displacedBy(waiting, { name: 'reboot' }, 3))).toEqual({ replaced: [], dropped: [] });
});

it('drops the oldest at the limit, and as many as an older, longer queue needs', () => {
  const waiting = [reboot('a'), reboot('b'), reboot('c')];
  expect(ids(displacedBy(waiting, { name: 'reboot' }, 3)).dropped).toEqual(['a']);
  expect(ids(displacedBy(waiting, { name: 'reboot' }, 2)).dropped).toEqual(['a', 'b']);
});

it('replaces a switch of the same output only, and that frees its place first', () => {
  const waiting = [reboot('a'), output('b', 1), output('c', 2)];
  const next = { name: 'output.set' as const, properties: { index: 2, on: false } };
  expect(ids(displacedBy(waiting, next, 3))).toEqual({ replaced: ['c'], dropped: [] });
  expect(ids(displacedBy(waiting, next, 2))).toEqual({ replaced: ['c'], dropped: ['a'] });
});
