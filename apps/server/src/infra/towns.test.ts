import { expect, it } from 'vitest';
import { nearTown } from './towns.js';

it('says how far and which way from the nearest town a position is', () => {
  // Kungälv is at 57.871, 11.981.
  expect(nearTown(57.871, 11.981)).toBe('near Kungälv');
  expect(nearTown(57.898, 11.981)).toBe('near Kungälv, 3 km N');
  expect(nearTown(57.871, 11.947)).toBe('near Kungälv, 2 km W');
});

it('finds the nearest town across the 180th meridian and from far out at sea', () => {
  // Between Taveuni (179.98 W) and Vanua Levu in Fiji, a town may be on the other side of the line.
  const west = nearTown(-16.85, 179.999);
  const east = nearTown(-16.85, -179.999);
  expect(west.split(',')[0]).toBe(east.split(',')[0]);
  expect(nearTown(-48.9, -123.4)).toMatch(/^near .+, \d{4} km [NESW]{1,2}$/);
});
