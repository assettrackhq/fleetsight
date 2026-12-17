// What a letter is made of: the markup the client draws, the text beside it, and the checks on
// what an admin may set. The wire (relay, queue) is tested where it is spoken.

import { DEFAULT_LETTERS, type LetterEvent, letterBrand, writeLetter } from '@fleetsight/contract';
import { expect, it } from 'vitest';
import { checkLetters } from './lettersStore.js';

const brand = { ...letterBrand({ installName: 'Acme <Fleet>' }), support: 'help@acme.test' };
const event: LetterEvent = {
  unit: 'Van "3"',
  type: 'phone_use',
  severity: 7,
  time: '08:14',
  speed: '54 km/h',
  link: 'https://fleet.test/events/e1',
};

it('escapes every value it puts into the markup, and keeps the plain text plain', () => {
  const letter = writeLetter(
    DEFAULT_LETTERS,
    'A&B',
    [event],
    3,
    brand,
    'https://fleet.test/events',
  );
  expect(letter.html).toContain('Van &quot;3&quot;');
  expect(letter.html).toContain('Acme &lt;Fleet&gt;');
  expect(letter.html).not.toContain('%3C');
  expect(letter.text).toContain('Van "3"');
  expect(letter.text).toContain('Open the event: https://fleet.test/events/e1');
});

it('draws the dark palette only when asked, and marks parts only for a preview', () => {
  const plain = writeLetter(DEFAULT_LETTERS, 'A', [event], 3, brand, '');
  const dark = writeLetter(DEFAULT_LETTERS, 'A', [event], 3, brand, '', {
    scheme: 'dark',
    parts: true,
  });
  expect(plain.html).not.toContain('data-part');
  expect(dark.html).toContain('data-part="button"');
  expect(dark.html).not.toBe(plain.html);
});

it('leaves the button out when it is switched off or has nowhere to go', () => {
  const off = { ...DEFAULT_LETTERS, single: { enabled: true, button: false } };
  expect(writeLetter(off, 'A', [event], 3, brand, '').html).not.toContain('Open the event');
  expect(
    writeLetter(DEFAULT_LETTERS, 'A', [{ ...event, link: '' }], 3, brand, '').text,
  ).not.toContain('Open the event');
});

it('reports a switched-off kind so nothing is sent for it', () => {
  const off = { ...DEFAULT_LETTERS, digest: { enabled: false, button: true } };
  const two = [event, { ...event, unit: 'Truck' }];
  expect(writeLetter(off, 'A', two, 3, brand, '').enabled).toBe(false);
  expect(writeLetter(off, 'A', [event], 3, brand, '').enabled).toBe(true);
});

it('refuses a blank template, a long button, a bad reply-to and a foreign key', () => {
  const bad = (asked: unknown) => checkLetters(asked as never, DEFAULT_LETTERS);
  expect(bad({ singleSubject: '  ' })).toBeTypeOf('string');
  expect(bad({ singleButton: 'x'.repeat(500) })).toBeTypeOf('string');
  expect(bad({ sender: { replyTo: 'not an address' } })).toBeTypeOf('string');
  expect(bad({ singleSubjet: 'Alarm' })).toBe('letters has no singleSubjet');
  expect(bad({ sender: { reply: 'ops@acme.test' } })).toBe('letters.sender has no reply');
});

it('accepts a sender, a kind switch and a template', () => {
  const ok = checkLetters(
    {
      singleHeading: 'Alarm on {unit}',
      digest: { enabled: false },
      sender: { name: 'Acme Fleet', replyTo: 'ops@acme.test', signature: 'Thanks' },
    } as never,
    DEFAULT_LETTERS,
  );
  expect(typeof ok).not.toBe('string');
});
