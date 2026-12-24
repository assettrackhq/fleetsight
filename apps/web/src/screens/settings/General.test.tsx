import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { settings } from '@/mock/handle/settings';
import { GeneralForm, RetentionConfirm } from './General';

/// Everything the retention sweep cuts by this setting, bar the video the row is named after.
const SWEPT = [
  'Routes, sensor readings',
  'device logs',
  'unprocessed device messages',
  'alert history',
  'API requests',
];
/// The row names them mid-sentence and the question starts with them, so case is left out.
const namesSwept = (html: string) => {
  for (const what of SWEPT) expect(html.toLowerCase()).toContain(what.toLowerCase());
};

describe('GeneralForm', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <GeneralForm data={settings} mayWrite keep={() => {}} rename={async () => true} />
    </MemoryRouter>,
  );

  it('names the organization, time and retention in one centred column, with no distance setting', () => {
    for (const text of ['Organization', 'Name', 'Time and retention', 'Time zone'])
      expect(html).toContain(text);
    expect(html).not.toContain('Distance');
    expect(html).toContain('Keep video for');
    expect(html).toContain(settings.installName);
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>.*Name.*Demo fleet/);
    expect(html).not.toContain('<input');
    expect(html).toContain('max-w-[720px]');
    expect(html).not.toContain('aria-pressed');
  });

  it('says what else the video period covers', () => {
    namesSwept(html);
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
          rename={async () => true}
        />
      </MemoryRouter>,
    );
    expect(unset).toContain('Not set');
    expect(unset).toContain('jobs run in UTC');
    expect(html).not.toContain('Not set');
    expect(html).not.toContain('jobs run in UTC');
  });
});

describe('RetentionConfirm', () => {
  afterEach(() => void vi.useRealTimers());

  it('names the day history is deleted back from', () => {
    vi.useFakeTimers({ now: new Date('2026-03-18T12:00:00Z') });
    const html = renderToStaticMarkup(
      <RetentionConfirm days={7} onClose={() => {}} onConfirm={() => {}} />,
    );
    expect(html).toContain('11 Mar 2026');
    namesSwept(html);
    expect(html).toContain('cannot be restored');
    expect(html).toContain('Trips stay');
  });
});
