import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Figures } from './items';

describe('Figures', () => {
  it('draws the compact layout on the first render instead of waiting for a measurement', () => {
    const html = renderToStaticMarkup(
      createElement(Figures, {
        items: [{ key: 'status', label: 'Status', value: 'moving' }],
      }),
    );
    expect(html.startsWith('<dl')).toBe(true);
    expect(html).not.toContain('overflow-y-auto');
  });
});
