import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Palette } from '@/components/icons';
import { Layer } from '@/components/ui/field/shared';
import { PickRow } from './base';

const shown = vi.hoisted(() => ({ layer: null as HTMLElement | null }));

vi.mock('@radix-ui/react-popover', async () => {
  const React = await import('react');
  return {
    Root: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', null, children),
    Trigger: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('button', { type: 'button', ...props }, children),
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
    Content: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', null, children),
  };
});

describe('setting-row menu', () => {
  it('portals into the layer of the dialog it is opened in', () => {
    const dialog = {};
    shown.layer = dialog as HTMLElement;
    const html = renderToStaticMarkup(
      <Layer.Provider value={dialog as HTMLElement}>
        <PickRow
          icon={Palette}
          label="Base colour"
          options={[{ value: 'neutral', label: 'Neutral' }]}
          value="neutral"
          onChange={() => {}}
        />
      </Layer.Provider>,
    );
    expect(html).toContain('data-portal="layer"');
  });
});
