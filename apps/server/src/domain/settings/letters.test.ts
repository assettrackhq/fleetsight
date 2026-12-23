// What a letter is made of: the markup the client draws, the text beside it, and the checks on
// what an admin may set. The wire (relay, queue) is tested where it is spoken.

import { type Content, DEFAULT_LETTERS, dress, letterBrand } from '@routly/contract';
import { expect, it } from 'vitest';
import { checkLetters, lettersFrom, lettersToStore } from './lettersStore.js';

const brand = { ...letterBrand({ installName: 'Acme <Fleet>' }), support: 'help@acme.test' };
const { sender } = DEFAULT_LETTERS;
const content: Content = {
  subject: 'Phone use on Van "3"',
  heading: 'Phone use on Van "3"',
  blocks: [{ text: 'At 08:14' }],
  button: { label: 'Open the event', url: 'https://fleet.test/events/e1' },
};

it('escapes every value it puts into the markup, and keeps the plain text plain', () => {
  const letter = dress(content, sender, brand);
  expect(letter.html).toContain('Van &quot;3&quot;');
  expect(letter.html).toContain('Acme &lt;Fleet&gt;');
  expect(letter.html).not.toContain('%3C');
  expect(letter.text).toContain('Van "3"');
  expect(letter.text).toContain('Open the event: https://fleet.test/events/e1');
});

it('draws the dark palette only when asked, and marks parts only for a preview', () => {
  const plain = dress(content, sender, brand);
  const dark = dress(content, sender, brand, { scheme: 'dark', parts: true });
  expect(plain.html).not.toContain('data-part');
  expect(dark.html).toContain('data-part="button"');
  expect(dark.html).not.toBe(plain.html);
});

it('leaves the button out when the letter has none', () => {
  const letter = dress({ ...content, button: null }, sender, brand);
  expect(letter.html).not.toContain('Open the event');
  expect(letter.text).not.toContain('Open the event');
});

it('refuses a blank or long button, a bad reply-to and a foreign key', () => {
  const bad = (asked: unknown) => checkLetters(asked, DEFAULT_LETTERS);
  expect(bad({ singleButton: '  ' })).toBe('the singleButton text is empty');
  expect(bad({ singleButton: 'x'.repeat(500) })).toBeTypeOf('string');
  expect(bad({ sender: { replyTo: 'not an address' } })).toBeTypeOf('string');
  expect(bad({ singleButon: 'Open' })).toBe('letters has no singleButon');
  expect(bad({ sender: { reply: 'ops@acme.test' } })).toBe('letters.sender has no reply');
});

it('accepts a sender, a button and a name', () => {
  const asked = {
    singleButton: 'Look',
    sender: { name: 'Acme Fleet', replyTo: 'ops@acme.test', signature: 'Thanks' },
    names: { phone_use: 'Phone' },
  };
  expect(checkLetters(asked, DEFAULT_LETTERS)).toEqual(asked);
});

it('reads a stored set without its retired templates, and the next save drops them', () => {
  const read = lettersFrom({
    digestSubject: 'Tonight',
    singleBody: 'Look',
    digest: { enabled: false, button: true },
    singleButton: 'Look',
  });
  expect(read).toEqual({ ...DEFAULT_LETTERS, singleButton: 'Look' });
  expect(lettersToStore(read)).toEqual({ singleButton: 'Look' });
});
