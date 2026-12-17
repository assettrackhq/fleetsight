import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { adoptLimits } from '@/app/limits';
import { ExpiryRow, expiryOptions, ShareReady } from './ShareLinks';

describe('ExpiryRow', () => {
  const limits = { shareDefaultDays: 14, shareMostDays: 30 } as Parameters<typeof adoptLimits>[0];

  it('offers a configured default as an option when it is not one of the presets', () => {
    expect(expiryOptions(14, 30)).toEqual([1, 7, 14, 30]);
    expect(expiryOptions(7, 30)).toEqual([1, 7, 30]);
    expect(expiryOptions(30, 30)).toEqual([1, 7, 30]);
  });

  it('names the expiry select for a screen reader', () => {
    adoptLimits(limits);
    const html = renderToStaticMarkup(<ExpiryRow days={14} onDays={() => {}} />);
    expect(html).toContain('aria-label="Expires"');
  });
});

describe('ShareReady', () => {
  it('names its read-only fields and copies them through the shared copy mark', () => {
    const html = renderToStaticMarkup(
      <ShareReady
        made={{
          url: 'https://example.test/s/abc',
          password: 'tern-lamp-42',
          expiresAt: '2026-12-20T00:00:00.000Z',
        }}
      />,
    );
    expect(html).toContain('aria-label="Link"');
    expect(html).toContain('aria-label="Password"');
    expect(html).toContain('aria-label="Copy link"');
    expect(html).toContain('aria-label="Copy password"');
    expect(html).toContain('aria-live="polite"');
  });
});
