import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';
import { PaneSection } from './panel';

describe('PaneSection', () => {
  it('draws a plain sentence-case title and stays open inside Settings', () => {
    const html = renderToStaticMarkup(
      <FlatHost.Provider value>
        <PaneSection title="When" count={2}>
          <div />
        </PaneSection>
      </FlatHost.Provider>,
    );
    expect(html).toContain('<h3');
    expect(html).toContain('text-body font-semibold');
    expect(html).toContain('When');
    expect(html).toContain('text-muted-foreground tabular-nums');
    expect(html).not.toContain('<details');
    expect(html).not.toContain('uppercase');
  });

  it('keeps the folding sections outside Settings', () => {
    const html = renderToStaticMarkup(
      <PaneSection title="Value" count={2}>
        <div />
      </PaneSection>,
    );
    expect(html).toContain('<details');
    expect(html).toContain('<summary');
    expect(html).toContain('uppercase');
    expect(html).toContain('rotate-180');
  });

  it('draws an untitled block with no heading', () => {
    const html = renderToStaticMarkup(
      <FlatHost.Provider value>
        <PaneSection>
          <div>Name</div>
        </PaneSection>
      </FlatHost.Provider>,
    );
    expect(html).toContain('<section');
    expect(html).not.toContain('<h3');
    expect(html).not.toContain('<details');
  });
});
