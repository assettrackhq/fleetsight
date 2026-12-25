import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EditTable } from './table';

describe('EditTable', () => {
  it('names each row group and its remove button, with the headers read out', () => {
    const rows = [
      [createElement('input', { key: 'a', 'aria-label': 'From' })],
      [createElement('input', { key: 'b', 'aria-label': 'From' })],
    ];
    const html = renderToStaticMarkup(
      createElement(EditTable, {
        label: 'Intervals',
        columns: [{ label: 'From', width: '1fr' }],
        rows,
        onAdd: () => {},
        onRemove: () => {},
      }),
    );
    const header = html.match(/<\w+[^>]*><\w+[^>]*>From<\/\w+>/)?.[0];
    if (!header) throw new Error('the table has no From header');
    expect(header).not.toContain('aria-hidden');
    // A div, as Chromium ignores subgrid on a fieldset.
    expect(html.match(/<div data-row="true" role="group"/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Row 1"');
    expect(html).toContain('aria-label="Row 2"');
    expect(html).toContain('aria-label="Remove row 1"');
    expect(html).toContain('title="Remove"');
    expect(html).toContain('aria-label="Remove row 2"');
    expect(html).not.toContain('aria-label="Remove"');
  });
});
