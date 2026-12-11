// Pins that no answer carries a key, that an error says what to do instead, and that a page
// stops offering a cursor at the end of the rows.
import { expect, it } from 'vitest';
import { fail, MOST, ok, PAGE, page, redact, scrub, window } from './wire.js';

const KEY = 'fsk_9d3f8a2b7c41e60d59f3a8b2c7d14e05';

it('takes a key out of text wherever it sits', () => {
  expect(redact(`use ${KEY} to connect`)).toBe('use fsk_… to connect');
  expect(redact(`${KEY}`)).toBe('fsk_…');
  /// Two in one sentence, and one with the punctuation of a real paste around it.
  expect(redact(`${KEY}, and ${KEY}.`)).toBe('fsk_…, and fsk_….');
  /// Not a key: the prefix on its own is the word, not a secret.
  expect(redact('the fsk_ prefix')).toBe('the fsk_ prefix');
  expect(redact('nothing to hide')).toBe('nothing to hide');
});

it('takes a key out of a whole answer, however deep it is buried', () => {
  const at = new Date(1_700_000_000_000);
  const scrubbed = scrub({
    name: `report ${KEY}`,
    rows: [{ note: KEY }, { note: 'clean' }],
    nested: { deeper: { note: `x ${KEY} y` } },
    [KEY]: 'a key used as a key',
    count: 3,
    when: at,
    missing: null,
  });

  expect(JSON.stringify(scrubbed)).not.toContain(KEY);
  expect(scrubbed.rows[0]?.note).toBe('fsk_…');
  expect(scrubbed.rows[1]?.note).toBe('clean');
  expect(scrubbed.nested.deeper.note).toBe('x fsk_… y');
  expect(Object.keys(scrubbed)).toContain('fsk_…');
  /// Numbers, nulls and dates come back as themselves: a scrub that mangled them would quietly
  /// change what the model is told.
  expect(scrubbed.count).toBe(3);
  expect(scrubbed.missing).toBeNull();
  expect(scrubbed.when).toBe(at);
});

it('answers with a sentence and the data behind it, both clean', () => {
  const answer = ok(`made with ${KEY}`, { token: KEY, units: 2 });
  expect(answer.content[0]?.text).toBe('made with fsk_…');
  expect(answer.structuredContent).toEqual({ token: 'fsk_…', units: 2 });
  expect(answer.isError).toBeUndefined();
  expect(ok('nothing attached').structuredContent).toBeUndefined();
});

it('says what went wrong, what to branch on and what to do instead', () => {
  const bad = fail('no_scope', 'not allowed: sd.request', 'Ask for a key with the operator role.');
  expect(bad.isError).toBe(true);
  expect(bad.structuredContent).toEqual({
    error: 'not allowed: sd.request',
    code: 'no_scope',
    hint: 'Ask for a key with the operator role.',
  });
  /// The text is both halves, because a client that shows only the text still has to be useful.
  expect(bad.content[0]?.text).toContain('not allowed');
  expect(bad.content[0]?.text).toContain('operator role');
});

it('offers a cursor only while there are rows behind it', () => {
  expect(page([1, 2], 5, 0)).toEqual({ rows: [1, 2], total: 5, nextCursor: '2' });
  expect(page([3, 4], 5, 2)).toEqual({ rows: [3, 4], total: 5, nextCursor: '4' });
  /// The last page: a cursor here would send a model round again for nothing.
  expect(page([5], 5, 4)).toEqual({ rows: [5], total: 5 });
  expect(page([], 0, 0)).toEqual({ rows: [], total: 0 });
});

it('holds a window to something this server can answer', () => {
  expect(window()).toEqual({ offset: 0, limit: PAGE });
  expect(window('2', 10)).toEqual({ offset: 2, limit: 10 });
  /// Everything a model can get wrong about a cursor is the first page.
  for (const cursor of ['-5', 'nonsense', '', '1e9999']) {
    expect(window(cursor).offset).toBe(cursor === '1e9999' ? 1 : 0);
  }
  expect(window(undefined, 0).limit).toBe(PAGE);
  expect(window(undefined, -3).limit).toBe(1);
  expect(window(undefined, 10_000).limit).toBe(MOST);
  expect(window(undefined, 12.7).limit).toBe(12);
});

it('reads a cursor too large to be an exact offset as the first page', () => {
  expect(window('100000000000000000000').offset).toBe(0);
  expect(window('9007199254740993').offset).toBe(0);
  expect(window('9007199254740991').offset).toBe(9007199254740991);
});
