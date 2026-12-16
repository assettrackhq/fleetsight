// A person's stream slots: closing one stream twice gives back one slot, not two.

import { expect, it } from 'vitest';

process.env.FS_STREAM_MOST_PER_PERSON = '2';

const { subscribe } = await import('./stream.js');

it('gives a slot back once however often a stream is closed', () => {
  const reader = { org: 'acme', person: 'u-1' };
  const first = subscribe(() => {}, reader);
  const second = subscribe(() => {}, reader);
  if (!first || !second) throw new Error('the hub refused a stream this test needs');
  first();
  first();
  const third = subscribe(() => {}, reader);
  expect(third).not.toBeNull();
  expect(subscribe(() => {}, reader)).toBeNull();
  second();
  third?.();
});
