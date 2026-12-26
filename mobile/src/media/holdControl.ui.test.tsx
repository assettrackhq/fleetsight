import { createElement, type ReactNode } from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { MediaItem } from '@/api/schema';
import { MediaHold } from './holdControl';
import { MEDIA_FILE, MEDIA_STORY } from './media.fixtures';

const native = vi.hoisted(() => ({
  hold: vi.fn(),
  release: vi.fn(),
  read: vi.fn(),
  lost: vi.fn(),
  phase: 'in',
  holdError: null as string | null,
}));
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  call: native.read,
}));
vi.mock('@/api/hooks', () => ({
  useSend: (_method: string, path: string) => ({
    send: path === '/v1/media/hold' ? native.hold : native.release,
    busy: false,
    error: path === '/v1/media/hold' ? native.holdError : null,
  }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.example.com', phase: native.phase, lost: native.lost }),
}));
vi.mock('@/lib/feel', () => ({ feel: { done: vi.fn(), refused: vi.fn() } }));
vi.mock('@/ui', () => ({
  Group: ({ children, note }: { children: ReactNode; note: string }) =>
    createElement('group', { note }, children),
  ListRow: ({ title, onPress }: { title: string; onPress?: () => void }) =>
    createElement('button', { type: 'button', onPress }, title),
  Refusal: ({ children }: { children: ReactNode }) => createElement('error', null, children),
}));

const unheld = {
  ...MEDIA_STORY,
  parts: [{ ...MEDIA_STORY.parts[0], heldUntil: null, heldAt: null }],
} as MediaItem;
const onItem = vi.fn();

const mount = async (item: MediaItem = unheld) => {
  let screen: ReturnType<typeof create>;
  await act(async () => {
    screen = create(<MediaHold id="media-1" item={item} onItem={onItem} />);
  });
  return screen!;
};

const press = async (screen: ReturnType<typeof create>) => {
  await act(async () => {
    screen.root.findByType('button').props.onPress();
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  native.phase = 'in';
  native.holdError = null;
  native.hold.mockResolvedValue({ held: 1, heldUntil: '2099-02-01T00:00:00Z', skipped: 0 });
  native.release.mockResolvedValue({ released: 1 });
  native.read.mockResolvedValue(unheld);
});

describe('media hold control', () => {
  it('holds each real file id and adopts the exact returned story', async () => {
    const returned = { ...unheld, title: 'Returned story' };
    native.read.mockResolvedValue(returned);
    const screen = await mount();
    await press(screen);
    expect(native.hold).toHaveBeenCalledWith({ body: { ids: ['media-1'] } });
    expect(native.release).not.toHaveBeenCalled();
    expect(native.read).toHaveBeenCalledWith('https://fleet.example.com', 'get', '/v1/media/{id}', {
      params: { id: 'media-1' },
    });
    expect(onItem).toHaveBeenCalledWith(returned);
    expect(JSON.stringify(screen.toJSON())).toContain('Held 1 of 1 files');
  });

  it('releases without dropping the returned object, even when no hold was confirmed released', async () => {
    const held = {
      ...unheld,
      parts: [{ ...MEDIA_FILE, heldUntil: '2099-02-01T00:00:00Z' }],
    } as MediaItem;
    native.release.mockResolvedValue({ released: 0 });
    native.read.mockResolvedValue(held);
    const screen = await mount(held);
    await press(screen);
    expect(native.release).toHaveBeenCalledWith({ body: { ids: ['media-1'] } });
    expect(native.hold).not.toHaveBeenCalled();
    expect(onItem).toHaveBeenCalledWith(held);
    expect(JSON.stringify(screen.toJSON())).toContain('1 were not confirmed');
  });

  it('does not fake a write or a read after a direct 403', async () => {
    native.hold.mockResolvedValue(null);
    native.holdError = 'Your role does not allow media.hold.';
    const screen = await mount();
    await press(screen);
    expect(native.read).not.toHaveBeenCalled();
    expect(onItem).not.toHaveBeenCalled();
    expect(JSON.stringify(screen.toJSON())).toContain(
      'camera-1: Your role does not allow media.hold.',
    );
  });

  it('requires a live session before either write', async () => {
    native.phase = 'out';
    const screen = await mount();
    await press(screen);
    expect(native.hold).not.toHaveBeenCalled();
    expect(native.release).not.toHaveBeenCalled();
    expect(native.read).not.toHaveBeenCalled();
    expect(onItem).not.toHaveBeenCalled();
    expect(JSON.stringify(screen.toJSON())).toContain('Sign in to change media holds');
  });

  it('keeps the shown object and exposes an error when the result read fails', async () => {
    native.read.mockRejectedValue(new ApiError(500, 'Current story unavailable'));
    const screen = await mount();
    await press(screen);
    expect(onItem).not.toHaveBeenCalled();
    const markup = JSON.stringify(screen.toJSON());
    expect(markup).toContain('The details on screen were not changed');
    expect(markup).toContain('Current story unavailable');
  });
});
