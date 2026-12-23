import { expect, it } from 'vitest';
import { namesTown } from './towns.js';

it('tells a town from a street and from nothing, alone or after a zone', () => {
  for (const text of ['near Kungälv', 'near Kungälv, 3 km N', 'Depot, near Kungälv, 3 km N'])
    expect(namesTown(text)).toBe(true);
  for (const text of ['Nearby Street 4, Miami', 'Depot', '', null, undefined, 7])
    expect(namesTown(text)).toBe(false);
});
