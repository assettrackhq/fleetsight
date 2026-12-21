import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { m } from '@/paraglide/messages.js';
import { RETRY_MS, START_TIMEOUT_MS, startStream } from './play';
import { Stream } from './stream';

vi.mock('@/app/limits', () => ({ limits: () => ({ cardWatchMinutes: 10 }) }));

const hls = vi.hoisted(() => ({
  supported: false,
  instances: [] as {
    handlers: Map<string, (event: unknown, data: unknown) => void>;
    loadSource: ReturnType<typeof vi.fn>;
    attachMedia: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    recoverMediaError: ReturnType<typeof vi.fn>;
  }[],
}));

vi.mock('hls.js/light', () => {
  class Hls {
    handlers = new Map<string, (event: unknown, data: unknown) => void>();
    loadSource = vi.fn();
    attachMedia = vi.fn();
    destroy = vi.fn();
    recoverMediaError = vi.fn();
    on(event: string, cb: (event: unknown, data: unknown) => void) {
      this.handlers.set(event, cb);
    }
    static isSupported = () => hls.supported;
    static Events = { ERROR: 'error', FRAG_LOADED: 'frag', MANIFEST_PARSED: 'manifest' };
    static ErrorTypes = { MEDIA_ERROR: 'media' };
    constructor() {
      hls.instances.push(this);
    }
  }
  return { default: Hls };
});

async function until(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i++) await Promise.resolve();
  expect(check()).toBe(true);
}

function fakeVideo() {
  return {
    src: '',
    load: vi.fn(),
    play: vi.fn(() => Promise.resolve()),
    onerror: null as ((event: Event) => void) | null,
  } as unknown as HTMLVideoElement;
}

describe('startStream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hls.supported = false;
    hls.instances.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it('keeps one native retry timer and clears it on teardown', async () => {
    const video = fakeVideo();
    const stop = startStream(video, '/live/index.m3u8');
    await until(() => video.onerror !== null);
    expect(video.play).toHaveBeenCalledTimes(1);
    video.onerror?.(new Event('error'));
    video.onerror?.(new Event('error'));
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(video.play).toHaveBeenCalledTimes(1);
  });

  it('retries a native error once when not torn down', async () => {
    const video = fakeVideo();
    startStream(video, '/live/index.m3u8');
    await until(() => video.onerror !== null);
    video.onerror?.(new Event('error'));
    video.onerror?.(new Event('error'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(video.play).toHaveBeenCalledTimes(2);
  });

  it('clearTimeout and gone check keep a fatal hls error from reloading after teardown', async () => {
    hls.supported = true;
    const video = fakeVideo();
    const stop = startStream(video, '/live/index.m3u8');
    await until(() => hls.instances.length === 1);
    const player = hls.instances[0]!;
    const fatal = { fatal: true, type: 'network' };
    player.handlers.get('error')?.({}, fatal);
    player.handlers.get('error')?.({}, fatal);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(hls.instances.length).toBe(1);
    expect(player.loadSource).toHaveBeenCalledTimes(1);
  });

  it('reloads the manifest in a fresh player per retry while alive', async () => {
    hls.supported = true;
    const video = fakeVideo();
    startStream(video, '/live/index.m3u8');
    await until(() => hls.instances.length === 1);
    const first = hls.instances[0]!;
    const fatal = { fatal: true, type: 'network' };
    first.handlers.get('error')?.({}, fatal);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    await until(() => hls.instances.length === 2);
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(first.loadSource).toHaveBeenCalledTimes(1);
    expect(hls.instances[1]!.loadSource).toHaveBeenCalledTimes(1);
  });

  it('keeps retrying a missing playlist for 20 s then reports the failure once', async () => {
    hls.supported = true;
    const video = fakeVideo();
    const onFail = vi.fn();
    startStream(video, '/live/index.m3u8', undefined, false, onFail);
    await until(() => hls.instances.length === 1);
    for (let i = 0; i < 25; i++) {
      const current = hls.instances[hls.instances.length - 1]!;
      current.handlers.get('error')?.({}, { fatal: true, type: 'network' });
      await vi.advanceTimersByTimeAsync(RETRY_MS);
      await until(() => hls.instances.length > i + 1 || onFail.mock.calls.length > 0);
    }
    expect(onFail).toHaveBeenCalledTimes(1);
    // About one fetch a second for 20 s, then the existing error state instead of more fetches.
    expect(hls.instances.length).toBeLessThanOrEqual(START_TIMEOUT_MS / RETRY_MS + 2);
    const count = hls.instances.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(hls.instances.length).toBe(count);
  });

  it('a playlist that arrives clears the retry deadline', async () => {
    hls.supported = true;
    const video = fakeVideo();
    const onFail = vi.fn();
    startStream(video, '/live/index.m3u8', undefined, false, onFail);
    await until(() => hls.instances.length === 1);
    const first = hls.instances[0]!;
    const fatal = { fatal: true, type: 'network' };
    first.handlers.get('error')?.({}, fatal);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    await until(() => hls.instances.length === 2);
    hls.instances[1]!.handlers.get('manifest')?.({}, {});
    hls.instances[1]!.handlers.get('error')?.({}, fatal);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    await until(() => hls.instances.length === 3);
    expect(onFail).not.toHaveBeenCalled();
  });

  it('keeps retrying a fatal error after a playlist loaded without the start deadline', async () => {
    hls.supported = true;
    const video = fakeVideo();
    const onFail = vi.fn();
    startStream(video, '/live/index.m3u8', undefined, false, onFail);
    await until(() => hls.instances.length === 1);
    hls.instances[0]!.handlers.get('manifest')?.({}, {});
    for (let i = 0; i < 25; i++) {
      const current = hls.instances[hls.instances.length - 1]!;
      current.handlers.get('error')?.({}, { fatal: true, type: 'network' });
      await vi.advanceTimersByTimeAsync(RETRY_MS);
      await until(() => hls.instances.length > i + 1);
    }
    expect(onFail).not.toHaveBeenCalled();
    expect(hls.instances.length).toBe(26);
  });

  it('keeps retrying a native error after its first picture without the start deadline', async () => {
    const video = fakeVideo();
    const onFail = vi.fn();
    startStream(video, '/live/index.m3u8', undefined, false, onFail);
    await until(() => video.onerror !== null);
    (video as unknown as { oncanplay?: (event: Event) => void }).oncanplay?.(new Event('canplay'));
    for (let i = 0; i < 25; i++) {
      video.onerror?.(new Event('error'));
      await vi.advanceTimersByTimeAsync(RETRY_MS);
    }
    expect(video.play).toHaveBeenCalledTimes(26);
    expect(onFail).not.toHaveBeenCalled();
  });
});

describe('QualityButton', () => {
  it('includes the visible quality in the accessible name', () => {
    const sd = renderToStaticMarkup(
      <Stream url="/live/index.m3u8" quality={{ sd: true, onToggle: () => {} }} />,
    );
    expect(sd).toContain(`aria-label="${m.common_term_sd()}, ${m.parts_tip_switch_to_hd()}"`);
    expect(sd).toContain(`>${m.common_term_sd()}</button>`);
    const hd = renderToStaticMarkup(
      <Stream url="/live/index.m3u8" quality={{ sd: false, onToggle: () => {} }} />,
    );
    expect(hd).toContain(`aria-label="${m.common_term_hd()}, ${m.parts_tip_switch_to_sd()}"`);
    expect(hd).toContain(`>${m.common_term_hd()}</button>`);
  });
});
