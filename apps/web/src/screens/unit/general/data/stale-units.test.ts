import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Me } from '@/api';
import { units } from '@/mock/fixtures';
import { INFO } from './info';
import type { BodyProps } from './model';

vi.mock('@/app/appearance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/appearance')>()),
  useAppearance: () => ({ density: 'comfortable' }),
}));

vi.mock('./scope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./scope')>()),
  useScopeUnits: () => ({ units: units.slice(0, 2), error: 'server down' }),
}));

const props: BodyProps = {
  scope: { unitIds: [] },
  me: {} as Me,
  config: { data: 'info', show: 'table', fields: [], only: {} },
  period: { from: '', to: '' },
  earlier: null,
  by: 'day',
  trips: null,
  go: () => {},
  onConfig: () => {},
};

describe('a failed reload of the fleet', () => {
  it('keeps the units already loaded under the error', () => {
    const out = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(INFO.Body, props)),
    );
    expect(out).toContain('server down');
    expect(out).toContain(units[0]!.name);
    expect(out).toContain(units[1]!.name);
  });
});
