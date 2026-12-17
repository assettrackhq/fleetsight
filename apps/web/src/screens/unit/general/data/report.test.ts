import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { START } from './custom-panel';
import type { ExtraProps } from './model';

const state = vi.hoisted(() => ({
  templates: null as { id: string; name: string }[] | null,
  error: null as string | null,
}));

vi.mock('@/app/appearance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/appearance')>()),
  useAppearance: () => ({ density: 'comfortable', chart: 'default' }),
}));
// The widget editor's own reads have no server snapshot.
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  useLoad: () => ({ data: null, error: null, loading: true, reload: () => {} }),
}));
vi.mock('@/domain/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/domain/reports')>();
  return {
    ...actual,
    useReportTemplates: () => ({
      templates: state.templates,
      error: state.error,
      reload: () => {},
    }),
  };
});

import { shownFor } from './number';
import { REPORT, templateSubject } from './report';

const props = (config: Partial<ExtraProps['config']> = {}): ExtraProps => ({
  scope: { unitIds: ['v1'] },
  config: { data: 'report', show: 'table', fields: [], only: {}, ...config },
  period: { from: '', to: '' },
  onChange: () => {},
});

describe('ReportRows', () => {
  const html = (config: Partial<ExtraProps['config']> = {}) => {
    const Extra = REPORT.Extra;
    if (!Extra) throw new Error('report has no Extra');
    return renderToStaticMarkup(createElement(Extra, props(config)));
  };

  it('shows the load error with a retry instead of an empty picker', () => {
    state.templates = null;
    state.error = 'server down';
    const out = html();
    expect(out).toContain('server down');
    expect(out).toContain('Try again');
  });

  it('shows a loading state while the templates load', () => {
    state.templates = null;
    state.error = null;
    expect(html()).toContain('skeleton');
  });

  it('picks a template for a template card and edits the widget of a card without one', () => {
    state.templates = [{ id: 'trips', name: 'Trips' }];
    state.error = null;
    const withId = html({ reportId: 'trips', widget: START });
    expect(withId).toContain('Template');
    expect(withId).toContain('Trips');
    expect(html({ widget: START })).not.toContain('Template');
  });
});

describe('the template run identity', () => {
  it('changes with the template and scope, not with the period', () => {
    const scope = { unitIds: ['v1'], groupIds: ['g1'] };
    expect(templateSubject(undefined, scope)).toBeNull();
    expect(templateSubject('trips', scope)).toBe(templateSubject('trips', { ...scope }));
    expect(templateSubject('trips', scope)).not.toBe(templateSubject('stops', scope));
    expect(templateSubject('trips', scope)).not.toBe(
      templateSubject('trips', { unitIds: ['v2'], groupIds: ['g1'] }),
    );
  });

  it('shows only an answer for the current template and scope', () => {
    const answer = { subject: 'trips|v1', ran: 'old' };
    expect(shownFor(answer, 'trips|v1')).toBe('old');
    expect(shownFor(answer, 'stops|v1')).toBeNull();
    expect(shownFor(answer, null)).toBeNull();
    expect(shownFor(null, 'trips|v1')).toBeNull();
  });
});
