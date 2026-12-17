import { expect, it } from 'vitest';

const { granted, watchGrant } = await import('./common.js');

it('signs two first grants at once with the one key both are checked against', async () => {
  const ends = new Date(Date.now() + 60_000);
  const grants = await Promise.all([watchGrant('t', ends), watchGrant('t', ends)]);
  expect(await Promise.all(grants.map((one) => granted('t', one)))).toEqual([true, true]);
});
