// What a letter is made of: the markup the client draws, the text beside it, and the checks on
// what an admin may set. The wire (relay, queue) is tested where it is spoken.

import { type Content, dress, letterBrand } from '@routly/contract';
import { expect, it } from 'vitest';

const brand = { ...letterBrand({ installName: 'Acme <Fleet>' }), support: 'help@acme.test' };
const content: Content = {
  subject: 'Phone use on Van "3"',
  heading: 'Phone use on Van "3"',
  blocks: [{ text: 'At 08:14' }],
  button: { label: 'Open the event', url: 'https://fleet.test/events/e1' },
};

it('escapes every value it puts into the markup, and keeps the plain text plain', () => {
  const letter = dress(content, brand);
  expect(letter.html).toContain('Van &quot;3&quot;');
  expect(letter.html).toContain('Acme &lt;Fleet&gt;');
  expect(letter.html).not.toContain('%3C');
  expect(letter.text).toContain('Van "3"');
  expect(letter.text).toContain('Open the event: https://fleet.test/events/e1');
});

it('leaves the button out when the letter has none', () => {
  const letter = dress({ ...content, button: null }, brand);
  expect(letter.html).not.toContain('Open the event');
  expect(letter.text).not.toContain('Open the event');
});
