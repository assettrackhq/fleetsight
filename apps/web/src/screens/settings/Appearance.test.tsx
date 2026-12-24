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

  it('offers four rows, each a dropdown, in one Interface group', () => {
    expect(html).toContain('Interface');
    // Every kind of row draws its label in this span, a switch or an input as well as a dropdown.
    const rows = [...html.matchAll(/<span class="shrink-0">([^<]+)<\/span>/g)].map((row) => row[1]);
    expect(rows).toEqual(['Theme', 'Accent', 'Motion', 'Thousands separator']);
    expect(html.match(/data-row-trigger/g)).toHaveLength(rows.length);
    expect(html).not.toContain('aria-pressed');
  });
});
