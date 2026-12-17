import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Field } from './data/model';
import { FieldsPicker, moveKey, orderOf } from './fields';

const fields: Field[] = [
  { key: 'speed', label: 'Speed' },
  { key: 'status', label: 'Status' },
];

describe('orderOf', () => {
  it('keeps the picked order and puts the rest after it', () => {
    expect(orderOf(fields, ['status']).map((r) => [r.field.key, r.on])).toEqual([
      ['status', true],
      ['speed', false],
    ]);
  });

  it('treats an empty pick as every field', () => {
    expect(orderOf(fields, []).map((r) => [r.field.key, r.on])).toEqual([
      ['speed', true],
      ['status', true],
    ]);
  });

  it('drops a repeated picked key instead of drawing the row twice', () => {
    expect(orderOf(fields, ['speed', 'speed', 'status']).map((r) => r.field.key)).toEqual([
      'speed',
      'status',
    ]);
  });
});

describe('moveKey', () => {
  it('moves a key one step and leaves it at either end', () => {
    expect(moveKey(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveKey(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(moveKey(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moveKey(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
  });
});

describe('FieldsPicker', () => {
  it('disables the last checked field so the picker cannot mean every field by clearing', () => {
    const html = renderToStaticMarkup(
      <FieldsPicker all={fields} picked={['speed']} onChange={() => {}} />,
    );
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toContain('disabled');
    expect(inputs[1]).not.toContain('disabled');
  });

  it('gives every field a reorder control', () => {
    const html = renderToStaticMarkup(
      <FieldsPicker all={fields} picked={['speed']} onChange={() => {}} />,
    );
    expect(html).toContain('aria-label="Reorder Speed"');
    expect(html).toContain('aria-label="Reorder Status"');
  });
});
