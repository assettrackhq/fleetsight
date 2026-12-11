import { expect, it } from 'vitest';
import { memory, oncePerFrame } from './fleet-repaint';
import { pictureKey, type VehicleLook } from './vehicle';

it('runs once a frame however many events ask, and not at all once cancelled', () => {
  const queue = new Map<number, () => void>();
  let next = 1;
  let runs = 0;
  const frames = oncePerFrame(
    () => {
      runs += 1;
    },
    (cb) => {
      queue.set(next, cb);
      return next++;
    },
    (id) => queue.delete(id),
  );
  for (let i = 0; i < 30; i++) frames.request();
  expect(queue.size).toBe(1);
  for (const cb of queue.values()) cb();
  queue.clear();
  expect(runs).toBe(1);
  frames.request();
  frames.cancel();
  expect(queue.size).toBe(0);
  frames.request();
  expect(queue.size).toBe(1);
});

it('reports a key only when it is new for that element', () => {
  const changed = memory<object>();
  const a = {};
  expect(changed(a, 'x')).toBe(true);
  expect(changed(a, 'x')).toBe(false);
  expect(changed(a, 'y')).toBe(true);
  expect(changed({}, 'y')).toBe(true);
});

it('changes the picture key of far fewer markers than a full repaint would redraw', () => {
  const N = 1000;
  const units = Array.from({ length: N }, (_, i) => ({ el: {}, heading: (i * 37) % 360 }));
  const looks = (bearing: number, zoom: number): VehicleLook[] =>
    units.map((u) => ({ body: '#fff', heading: u.heading, bearing, pitch: 0, zoom }));

  const changed = memory<object>();
  let before = 0;
  let after = 0;
  let repaints = 0;
  // A 30° turn fired as the map does, every half degree, then a zoom that keeps the van's size.
  const events = [
    ...Array.from({ length: 61 }, (_, i) => ({ bearing: i * 0.5, zoom: 14 })),
    ...Array.from({ length: 20 }, (_, i) => ({ bearing: 30, zoom: 14 + i * 0.05 })),
  ];
  for (const { bearing, zoom } of events) {
    repaints += 1;
    before += N;
    looks(bearing, zoom).forEach((look, i) => {
      const unit = units[i];
      if (unit && changed(unit.el, pictureKey(look))) after += 1;
    });
  }
  console.log(
    `${repaints} repaints of ${N} units: ${before} marker redraws before, ${after} after (first paint ${N})`,
  );
  expect(after).toBeLessThan(before / 10);
});
