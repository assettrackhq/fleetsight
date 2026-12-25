import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Palette } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Layer } from '@/components/ui/field/shared';
import { MenuRow, PickRow, RowSection, SectionRows } from './base';

const shown = vi.hoisted(() => ({
  layer: null as HTMLElement | null,
  content: null as Record<string, unknown> | null,
}));

vi.mock('@radix-ui/react-popover', async () => {
  const React = await import('react');
  return {
    Root: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', null, children),
    Trigger: ({
      children,
      asChild,
      ...props
    }: {
      children: React.ReactNode;
      asChild?: boolean;
    } & Record<string, unknown>) => {
      if (asChild && React.isValidElement<Record<string, unknown>>(children)) {
        return React.cloneElement(children, {
          'aria-haspopup': 'dialog',
          ...props,
          ...children.props,
        });
      }
      return React.createElement('button', { type: 'button', ...props }, children);
    },
    Portal: ({
      container,
      children,
    }: {
      container?: HTMLElement | null;
      children: React.ReactNode;
    }) =>
      React.createElement(
        'div',
        { 'data-portal': container === shown.layer ? 'layer' : 'body' },
        children,
      ),
    Content: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => {
      shown.content = props;
      return React.createElement('div', props, children);
    },
  };
});

const pick = (content = 'Dark') => (
  <PickRow
    icon={Palette}
    label="Theme"
    options={[{ value: 'dark', label: content }]}
    value="dark"
    onChange={() => {}}
  />
);

describe('setting-row menu', () => {
  it('portals into the layer of the dialog it is opened in', () => {
    const dialog = {};
    shown.layer = dialog as HTMLElement;
    const html = renderToStaticMarkup(
      <Layer.Provider value={dialog as HTMLElement}>{pick()}</Layer.Provider>,
    );
    expect(html).toContain('data-portal="layer"');
  });

  it('anchors the menu to the select button at the end of the row', () => {
    renderToStaticMarkup(pick());
    expect(shown.content?.align).toBe('end');
    expect(shown.content?.sideOffset).toBe(6);
    expect(shown.content?.collisionPadding).toBe(8);
    expect(String(shown.content?.className)).toContain(
      'max-h-[var(--radix-popover-content-available-height)]',
    );
  });

  it('draws the value as a trigger button at the row end and keeps the row a larger target', () => {
    const html = renderToStaticMarkup(pick());
    expect(html).toContain('data-row-trigger');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('Dark');
    const trigger = html.match(/<button[^>]*data-row-trigger[^>]*>/)?.[0] ?? '';
    expect(trigger).toContain('ml-auto');
  });

  it('runs a flat settings row twelve pixels past the content on both sides', () => {
    const html = renderToStaticMarkup(
      <FlatHost.Provider value>
        <RowSection title="Interface">{pick()}</RowSection>
      </FlatHost.Provider>,
    );
    expect(html).toContain('-mx-3');
    expect(html).toContain('w-[calc(100%+1.5rem)]');
    expect(html).toContain('after:left-3');
    expect(html).toContain('after:right-3');
    expect(html).not.toContain('m-0 min-w-0 cursor-pointer');
  });

  it('allows a section qualifier to wrap instead of truncating it', () => {
    const html = renderToStaticMarkup(
      <FlatHost.Provider value>
        <RowSection
          title="Named people with valid mail"
          titleClassName="whitespace-normal break-words"
        >
          {pick()}
        </RowSection>
      </FlatHost.Provider>,
    );
    const heading = html.match(/<h3[^>]*>/)?.[0] ?? '';
    expect(heading).toContain('min-w-0');
    expect(heading).toContain('whitespace-normal');
    expect(heading).toContain('break-words');
    expect(heading).not.toContain('truncate');
  });

  it('keeps the right chevron and row trigger for an editor menu', () => {
    const html = renderToStaticMarkup(
      <MenuRow icon={Palette} label="Name" value="Van 12" look="editor">
        {() => <span>Editor</span>}
      </MenuRow>,
    );
    expect(html).not.toContain('data-row-trigger');
    expect(shown.content?.align).toBe('start');
  });

  it('puts a row block at the content edge in a flat host and keeps its padding elsewhere', () => {
    const flat = renderToStaticMarkup(
      <FlatHost.Provider value>
        <SectionRows>{pick()}</SectionRows>
      </FlatHost.Provider>,
    );
    expect(flat).toContain('class="grid py-2"');
    expect(flat).toContain('-mx-3');
    const side = renderToStaticMarkup(<SectionRows>{pick()}</SectionRows>);
    expect(side).toContain('class="grid px-2 py-2"');
    expect(side).not.toContain('-mx-3');
  });
});
