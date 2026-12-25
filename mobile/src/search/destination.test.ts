import { describe, expect, it } from 'vitest';
import { hitHref } from './destination';
import type { Hit, SearchGroup } from './reader';

const cases: [SearchGroup, Hit<SearchGroup>, ReturnType<typeof hitHref>][] = [
  [
    'units',
    { id: 'unit-7' } as Hit<SearchGroup>,
    { pathname: '/unit/[id]', params: { id: 'unit-7' } },
  ],
  [
    'events',
    { event: { id: 'event-8' } } as Hit<SearchGroup>,
    { pathname: '/event/[id]', params: { id: 'event-8' } },
  ],
  [
    'media',
    { id: 'story-9' } as Hit<SearchGroup>,
    { pathname: '/media/[id]', params: { id: 'story-9' } },
  ],
  [
    'drivers',
    { driver: { id: 'driver-10' } } as Hit<SearchGroup>,
    { pathname: '/more/driver/[id]', params: { id: 'driver-10' } },
  ],
  ['reports', { id: 'saved-11', name: 'Fuel trend' } as Hit<SearchGroup>, null],
];

describe('search destination ownership', () => {
  it.each(cases)('routes a %s hit by its own actual identifier', (group, hit, expected) => {
    expect(hitHref(group, hit)).toEqual(expected);
  });
});
