import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shareRequestBody, useShareLink } from './share';

const native = vi.hoisted(() => ({
  send: vi.fn(),
  share: vi.fn(),
  choose: null as null | ((at: number | null) => void),
}));
vi.mock('@/api/hooks', () => ({
  useSend: () => ({ send: native.send, busy: false, error: null }),
}));
vi.mock('react-native', () => ({ Share: { share: native.share } }));
vi.mock('@/ui', () => ({
  ask: (_title: string, _choices: unknown[], choose: (at: number | null) => void) => {
    native.choose = choose;
  },
}));
vi.mock('@/lib/feel', () => ({
  feel: { done: vi.fn(), refused: vi.fn() },
}));

let begin: ReturnType<typeof useShareLink>['share'] | undefined;
function Probe() {
  begin = useShareLink().share;
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  native.send.mockResolvedValue({
    id: 'share-1',
    token: 'secret-token',
    password: 'shown-once-password',
    url: 'https://fleet.example.com/share/secret-token',
    expiresAt: '2026-01-02T00:00:00Z',
  });
  native.share.mockResolvedValue({ action: 'sharedAction' });
});
afterEach(() => {
  vi.useRealTimers();
  native.send.mockReset();
  native.share.mockReset();
  native.choose = null;
  begin = undefined;
  vi.restoreAllMocks();
});

describe('media link creation', () => {
  it('builds one exact days or until body with every selected file', () => {
    expect(shareRequestBody(['media-1', 'media-2'], 7, { map: true, sensors: false })).toEqual({
      ids: ['media-1', 'media-2'],
      days: 7,
      map: true,
      sensors: false,
    });
    expect(
      shareRequestBody(['media-1'], undefined, {
        map: false,
        sensors: true,
        until: '2026-02-01T00:00:00Z',
      }),
    ).toEqual({
      ids: ['media-1'],
      until: '2026-02-01T00:00:00Z',
      map: false,
      sensors: true,
    });
  });

  it('makes one POST and hands the one-time URL and password to the native text share', async () => {
    const logging = vi.spyOn(console, 'log').mockImplementation(() => {});
    renderToStaticMarkup(<Probe />);
    begin?.(['media-1', 'media-2'], 'Depot', { map: true, sensors: true });
    native.choose?.(0);
    await vi.advanceTimersByTimeAsync(400);
    await vi.waitFor(() => expect(native.share).toHaveBeenCalledOnce());
    expect(native.send).toHaveBeenCalledOnce();
    expect(native.send.mock.calls[0]?.[0]).toEqual({
      params: { id: 'media-1' },
      body: {
        ids: ['media-1', 'media-2'],
        days: 1,
        map: true,
        sensors: true,
      },
    });
    const message = String(native.share.mock.calls[0]?.[0]?.message);
    expect(message).toContain('shown-once-password');
    expect(message).toContain('secret-token');
    expect(JSON.stringify(logging.mock.calls)).not.toContain('shown-once-password');
    expect(logging).not.toHaveBeenCalled();
  });
});
