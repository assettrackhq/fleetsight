import type * as maplibregl from 'maplibre-gl';
import { expect, it } from 'vitest';
import type { Unit } from '@/api';
import { type Played, showPlayed } from './fleet-played';

it('puts the marker of a unit that stopped being ghosted back', () => {
  const a = { style: { display: 'none' } };
  const b = { style: { display: 'none' } };
  const markers = new Map([
    ['a', { getElement: () => a }],
    ['b', { getElement: () => b }],
  ]);
  const held = {
    pin: { current: null },
    car: { current: null },
    ghost: { current: 'a' },
    markers: { current: markers },
  } as unknown as Played;
  showPlayed({} as maplibregl.Map, held, { id: 'b' } as Unit, null);
  expect(a.style.display).toBe('');
  expect(b.style.display).toBe('');
  expect(held.ghost.current).toBeNull();
});
