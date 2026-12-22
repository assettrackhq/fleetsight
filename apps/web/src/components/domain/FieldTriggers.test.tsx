import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PeriodField } from './PeriodField';
import { UnitsField } from './UnitsField';

describe('field trigger names', () => {
  it('lets the period trigger be named by its label and value', () => {
    const html = renderToStaticMarkup(
      <PeriodField
        label="Period"
        value={{
          from: new Date(2026, 11, 2).toISOString(),
          to: new Date(2026, 11, 2).toISOString(),
        }}
        presetKey={null}
        presets={[]}
        onChange={() => {}}
      />,
    );
    expect(html).not.toContain('aria-label="Period"');
    expect(html).toContain('Period');
    expect(html).toContain('2 Dec');
  });

  it('lets the units trigger be named by its label and current pick', () => {
    const html = renderToStaticMarkup(
      <UnitsField
        units={[{ id: 'u1', name: 'Van 3', plate: '', model: '' }]}
        value={{ unitIds: ['u1'], groupIds: [] }}
        onChange={() => {}}
      />,
    );
    expect(html).not.toContain('aria-label');
    expect(html).toContain('Van 3');
  });
});
