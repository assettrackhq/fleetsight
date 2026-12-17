import type { SensorTemplate } from '@fleetsight/contract';
import { expect, it } from 'vitest';
import { askedOf } from './template';

const templates: SensorTemplate[] = [
  { id: 't1', name: 'One', entries: [], units: 0 },
  { id: 't2', name: 'Two', entries: [], units: 0 },
];

it('opens the confirm only for leaving or a template still in the list', () => {
  expect(askedOf(undefined, templates)).toEqual({ open: false });
  expect(askedOf(null, templates)).toEqual({ open: true, target: null });
  expect(askedOf('t2', templates)).toEqual({ open: true, target: templates[1] });
  expect(askedOf('gone', templates)).toEqual({ open: false });
});
