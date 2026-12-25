import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Clip, GONE_FILE, playbackExplanation } from './player';

vi.mock('expo', () => ({ useEventListener: vi.fn() }));
vi.mock('expo-video', () => ({ useVideoPlayer: vi.fn(), VideoView: () => null }));
vi.mock('react-native', () => ({
  Image: () => null,
  View: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.example.com', headers: {} }),
}));
vi.mock('@/theme', () => ({
  RADIUS: { md: 8 },
  SPACE: { xs: 4, lg: 16 },
  useTheme: () => ({ c: { muted: '#ddd', subtle: '#eee' } }),
}));
vi.mock('@/ui', () => ({
  Empty: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Txt: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
}));

describe('media file refusal states', () => {
  it('distinguishes pending and gone without mounting a player', () => {
    expect(renderToStaticMarkup(<Clip mediaId="one" status="pending" />)).toContain(
      'The file has not arrived from the camera yet.',
    );
    expect(renderToStaticMarkup(<Clip mediaId="one" status="gone" />)).toContain(GONE_FILE);
  });

  it('shows the actual type and an unverified-format explanation after player rejection', () => {
    const explanation = playbackExplanation('video/quicktime', {
      message: 'The decoder rejected the source.',
    });
    expect(explanation).toContain('video/quicktime');
    expect(explanation).toContain('unverified');
    expect(
      renderToStaticMarkup(<Clip mediaId="one" kind="other" contentType="video/quicktime" />),
    ).toContain('video/quicktime');
  });

  it('keeps an explicit native 410 distinct from every other rejection', () => {
    expect(playbackExplanation('video/mp4', { message: 'HTTP response code 410' })).toBe(GONE_FILE);
    expect(playbackExplanation('video/mp4', { message: 'HTTP response code 404' })).not.toBe(
      GONE_FILE,
    );
  });

  it('reads a photo HTTP 410 as retention removal, not an unverified format', () => {
    expect(playbackExplanation('image/jpeg', { message: 'Response code: 410' })).toBe(GONE_FILE);
    expect(playbackExplanation('image/jpeg', { message: 'Response code: 404' })).not.toBe(
      GONE_FILE,
    );
  });
});
