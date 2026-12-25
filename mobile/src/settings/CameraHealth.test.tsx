import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import { since } from '@/lib/format';
import { cameraHealthFixture } from '@/settings/camera.fixture';
import { CameraHealth } from './CameraSettings';

vi.mock('@/ui', () => ({
  Group: ({ children }: { children?: import('react').ReactNode }) => <section>{children}</section>,
  ListRow: ({ title }: { title: string }) => <p>{title}</p>,
}));
vi.mock('react-native', () => ({ Switch: () => null }));
vi.mock('@/theme', () => ({ useTheme: () => ({ c: { success: 'green' } }) }));

vi.mock('@/api/hooks', () => ({ useSend: vi.fn() }));
vi.mock('@/lib/feel', () => ({ feel: {} }));

describe('Camera health in Settings', () => {
  for (const [reason, words] of [
    ['offline', 'Offline · not reporting'],
    ['channel_lost', 'No video on camera 1'],
    ['storage', 'Card missing or failing'],
    ['lens_covered', 'Lens covered on camera 2'],
  ] as const) {
    it(`explains ${reason}, including when the server observed it`, () => {
      const unit = { ...fixtureUnit(1), cameraHealth: cameraHealthFixture(reason) };
      const markup = renderToStaticMarkup(<CameraHealth unit={unit} />);
      expect(markup).toContain('Needs attention');
      expect(markup).toContain(words);
      expect(markup).toContain(
        since(reason === 'offline' ? '2026-12-24T04:00:00.000Z' : '2026-12-25T04:00:00.000Z'),
      );
    });
  }

  it('says no data without inventing a reason', () => {
    const unit = { ...fixtureUnit(0), cameraHealth: { status: 'no_data' as const, reasons: [] } };
    const markup = renderToStaticMarkup(<CameraHealth unit={unit} />);
    expect(markup).toContain('No data');
    expect(markup).not.toContain('Needs attention');
  });
});
