import { expect, it } from 'vitest';

process.env.FS_SECRET_KEY = 'a passphrase of thirty-two characters or more';
const { seal, unseal } = await import('./sealed.js');

it('opens what it sealed, only under the same context', () => {
  const sealed = seal('the api key', 'tachosync:org-a');
  expect(sealed).not.toContain('the api key');
  expect(unseal(sealed, 'tachosync:org-a')).toBe('the api key');
  expect(() => unseal(sealed, 'tachosync:org-b')).toThrow();
});

it('refuses a value altered after sealing', () => {
  const [v, iv, tag, body] = seal('the api key', 'c').split('.');
  const flipped = `${body?.[0] === 'A' ? 'B' : 'A'}${body?.slice(1)}`;
  expect(() => unseal([v, iv, tag, flipped].join('.'), 'c')).toThrow();
  expect(() => unseal('plain text', 'c')).toThrow(/not a sealed value/);
});

it('seals the same text differently each time', () => {
  expect(seal('k', 'c')).not.toBe(seal('k', 'c'));
});
