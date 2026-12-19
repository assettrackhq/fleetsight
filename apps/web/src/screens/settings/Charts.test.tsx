import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/appearance', () => ({ setAppearance: () => {} }));
vi.mock('@/charts/look', () => ({ useLook: () => ({ palette: 'default' }) }));
vi.mock('@/charts/style', () => ({ useStyle: () => 'plain' }));
vi.mock('./ChartSample.tsx', () => ({ ChartSample: () => 'PREVIEW' }));

import { ChartLook } from './Charts';

describe('ChartLook', () => {
  it('puts the Style and Palette rows above the sample preview', () => {
    const html = renderToStaticMarkup(<ChartLook />);
    expect(html.indexOf('Style')).toBeLessThan(html.indexOf('Palette'));
    expect(html.indexOf('Palette')).toBeLessThan(html.indexOf('PREVIEW'));
  });
});
