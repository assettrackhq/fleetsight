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

  it('names the organization and its units and time in one centred column', () => {
    for (const text of ['Organization', 'Name', 'Units and time', 'Time zone', 'Distance'])
      expect(html).toContain(text);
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
});
