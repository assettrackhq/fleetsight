import { expect, it } from 'vitest';
import { clampDock, dockDefault } from './dock';

it('starts the docked pane at a quarter of the map, never under 17.5rem', () => {
  expect(dockDefault(1000)).toBe(280);
  expect(dockDefault(1600)).toBe(385);
});

it('clamps a dragged width between the default share and half the row', () => {
  expect(clampDock(100, 1000)).toBe(280);
  expect(clampDock(350, 1000)).toBe(350);
  expect(clampDock(900, 1000)).toBe(500);
  expect(clampDock(300, 1600)).toBe(385);
  expect(clampDock(900, 1600)).toBe(800);
  expect(clampDock(900, 640)).toBe(320);
});
