import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Card, CardHead } from '@/components/ui/card';
import { RowSection } from '@/components/ui/setting-rows';
import { ContentColumn, FillHost, FlatHost, HostHeading } from './ContentContext';

describe('ContentContext', () => {
  it('caps a reading column outside a host and fills one inside it', () => {
    const capped = renderToStaticMarkup(<ContentColumn>row</ContentColumn>);
    expect(capped).toContain('max-w-[720px]');
    expect(capped).toContain('mx-auto');
    const filled = renderToStaticMarkup(
      <FillHost.Provider value>
        <ContentColumn>row</ContentColumn>
      </FillHost.Provider>,
    );
    expect(filled).not.toContain('max-w-[720px]');
    expect(filled).not.toContain('mx-auto');
  });

  it('draws cards and their heads plain inside a flat host', () => {
    const carded = renderToStaticMarkup(
      <Card>
        <CardHead title="Profile" />
      </Card>,
    );
    expect(carded).toContain('shadow-card');
    expect(carded).toContain('border-border');
    const flat = renderToStaticMarkup(
      <FlatHost.Provider value>
        <Card>
          <ContentColumn>
            <CardHead title="Profile" />
            <RowSection title="Profile">row</RowSection>
          </ContentColumn>
        </Card>
      </FlatHost.Provider>,
    );
    expect(flat).not.toContain('shadow-card');
    expect(flat).not.toContain('rounded-lg');
    expect(flat).toContain('gap-4');
    expect(flat).toContain('section+section');
    expect(flat).toContain(':mt-4');
    expect(flat).toContain('<h3');
    expect(flat).toContain('row');
  });

  it('drops a card head whose title repeats the host heading', () => {
    const plain = renderToStaticMarkup(<RowSection title="Appearance">row</RowSection>);
    expect(plain).toContain('<h3');
    const hosted = renderToStaticMarkup(
      <HostHeading.Provider value="Appearance">
        <RowSection title="Appearance">row</RowSection>
      </HostHeading.Provider>,
    );
    expect(hosted).not.toContain('<h3');
    expect(hosted).toContain('row');
  });
});
