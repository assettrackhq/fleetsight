import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { settings } from '@/mock/handle/settings';
import { GeneralForm } from './General';

describe('GeneralForm', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <GeneralForm data={settings} mayWrite keep={() => {}} />
    </MemoryRouter>,
  );

  it('names the organization, time and retention in one centred column, with no distance setting', () => {
    for (const text of ['Organization', 'Name', 'Time and retention', 'Time zone'])
      expect(html).toContain(text);
    expect(html).not.toContain('Distance');
    expect(html).toContain('Keep video for');
    expect(html).toContain(settings.installName);
    expect(html).toMatch(/<input[^>]*value="Demo fleet/);
    expect(html).toContain('max-w-[720px]');
    expect(html).not.toContain('aria-pressed');
  });

  it('leaves the camera connection to the units', () => {
    expect(html).not.toContain('Camera connection');
    expect(html).not.toContain(String(settings.camera.jt808));
  });

  it('says so while the organization has no time zone, and what then happens', () => {
    const unset = renderToStaticMarkup(
      <MemoryRouter>
        <GeneralForm
          data={{ ...settings, timezone: 'UTC', timezoneSet: false }}
          mayWrite
          keep={() => {}}
        />
      </MemoryRouter>,
    );
    expect(unset).toContain('Not set');
    expect(unset).toContain('jobs run in UTC');
    expect(html).not.toContain('Not set');
    expect(html).not.toContain('jobs run in UTC');
  });
});
