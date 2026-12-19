import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, loading: false, reload: () => {} }),
}));

import { blank } from './draft';
import { AlertPanel } from './panel';

const render = (edit = blank()) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <FlatHost.Provider value>
        <AlertPanel
          edit={edit}
          people={[]}
          units={[]}
          groups={[]}
          eventTypes={[]}
          mayWrite
          busy={false}
          dirty={false}
          onChange={() => {}}
          onClose={() => {}}
          onSave={() => {}}
          onDelete={() => {}}
          items={[]}
          flat
        />
      </FlatHost.Provider>
    </MemoryRouter>,
  );

const saveButton = (html: string) => html.match(/<button[^>]*>Save<\/button>/)?.[0] ?? '';

describe('AlertPanel', () => {
  it('puts the alert name above the When group', () => {
    const html = render();
    expect(html.indexOf('Name')).toBeLessThan(html.indexOf('<h3'));
    expect(html).toContain('>When<');
  });

  it('shows the condition as the name placeholder and lets a valid new alert save at once', () => {
    const html = render();
    expect(html).toContain('placeholder="Speed above 90 km/h"');
    expect(saveButton(html)).not.toBe('');
    expect(saveButton(html)).not.toMatch(/\sdisabled(?:=""|\s|>)/);
  });

  it('names the first missing part above the footer when the alert cannot be saved yet', () => {
    const html = render({ ...blank(), actions: [] });
    expect(html).toContain('Add at least one action');
    expect(saveButton(html)).toMatch(/\sdisabled(?:=""|\s|>)/);
  });
});
