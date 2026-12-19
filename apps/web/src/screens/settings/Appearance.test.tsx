import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/appearance', async (original) => ({
  ...(await original<typeof import('@/app/appearance')>()),
  useAppearance: () => ({
    theme: 'dark',
    accent: 'blue',
    base: 'neutral',
    radius: 'soft',
    motion: 'full',
    thousands: 'comma',
    density: 'compact',
    scale: 'normal',
    shadow: 'flat',
    palette: 'default',
    style: 'hatch',
    curve: 'smooth',
    grid: true,
    labels: false,
    area: true,
    markers: false,
  }),
}));

vi.mock('./Charts.tsx', () => ({ ChartLook: () => null }));

import { AppearanceRows } from './Appearance';

describe('AppearanceRows', () => {
  const html = renderToStaticMarkup(<AppearanceRows />);

  it('offers the kept rows as dropdowns in one Interface group', () => {
    for (const label of ['Interface', 'Theme', 'Accent', 'Motion', 'Thousands separator'])
      expect(html).toContain(label);
    expect(html).not.toContain('aria-pressed');
  });

  it('no longer offers the removed appearance options', () => {
    for (const gone of [
      'Base colour',
      'Corners',
      'Colour',
      'Shape and type',
      'Numbers and motion',
      'Card shadow',
      'Table rows',
      'Text size',
      'Comfortable',
      'Compact',
      'Small',
      'Normal',
      'Large',
      'Flat',
      'Raised',
      'Sharp',
      'Soft',
      'Round',
      'Wide',
      'Stone',
      'Zinc',
      'Slate',
    ])
      expect(html).not.toContain(gone);
  });
});
