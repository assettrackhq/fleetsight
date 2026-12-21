// Plays one live or card playlist, retrying while the camera dials in and giving up on a stuck start.

import { limits } from '@/app/limits';

/** A playlist that is not there yet is the camera still dialling, not a dead stream. */
export const RETRY_MS = 1000;
/** How long a playlist may stay missing while the camera dials or switches streams. */
export const START_TIMEOUT_MS = 20_000;

/** Plays `url` into `video`, retrying while the camera is still dialling in; returns the teardown. */
export function startStream(
  video: HTMLVideoElement,
  url: string,
  onBytes?: (bytes: number) => void,
  fromStart = false,
  onFail?: () => void,
) {
  let gone = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let player: { destroy: () => void } | undefined;
  let loaded = 0;
  let failed = false;
  // Whether any playlist has arrived: the give-up deadline covers only the first start.
  let started = false;
  // Zero until a failure starts a retry window; cleared when the playlist arrives.
  let until = 0;

  const clearRetry = () => {
    clearTimeout(retry);
    retry = undefined;
  };

  const fail = () => {
    if (gone || failed) return;
    failed = true;
    until = 0;
    clearRetry();
    player?.destroy();
    player = undefined;
    onFail?.();
  };

  /** Try again after a missing playlist: a bounded start before the first playlist, then forever. */
  const retryAfter = (again: () => void) => {
    if (gone || failed) return;
    if (started) {
      clearRetry();
      retry = setTimeout(() => {
        if (!gone && !failed) again();
      }, RETRY_MS);
      return;
    }
    const now = Date.now();
    if (until === 0) until = now + START_TIMEOUT_MS;
    const left = until - now;
    if (left <= 0) return fail();
    clearRetry();
    retry = setTimeout(
      () => {
        if (!gone && !failed) again();
      },
      Math.min(RETRY_MS, left),
    );
  };

  const startHls = async () => {
    // The light build: no alternate audio, no subtitles, no DRM, and a third smaller.
    const { default: Hls } = await import('hls.js/light');
    if (gone || failed) return;
    if (!Hls.isSupported()) return playNative();
    // A card order plays this long at most: all of it may be held ahead of the picture.
    const cardAhead = limits().cardWatchMinutes * 60;
    const hls = new Hls({
      // Three segments behind the live edge: any closer and a late segment stalls it.
      liveSyncDurationCount: 3,
      // A card arrives faster than it plays: start at its first segment, never jump to the newest,
      // and fetch as far ahead as it has come, so what is loaded can be seen and sought.
      ...(fromStart
        ? { startPosition: 0, maxBufferLength: cardAhead, maxMaxBufferLength: cardAhead }
        : {}),
      // The player retries the whole manifest itself below, with a deadline only before a playlist arrives.
      manifestLoadPolicy: {
        default: {
          maxTimeToFirstByteMs: Infinity,
          maxLoadTimeMs: START_TIMEOUT_MS,
          timeoutRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 },
          errorRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 },
        },
      },
    });
    player = hls;
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal || gone || failed) return;
      // A fatal error on a live stream is usually the camera reconnecting.
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError();
        return;
      }
      // A fresh instance fetches the playlist again; hls.js stops on a 404 of its own.
      if (player === hls) {
        hls.destroy();
        player = undefined;
      }
      retryAfter(() => void startHls());
    });
    // Loading the source again here would parse it again, and never get to playing.
    hls.on(Hls.Events.FRAG_LOADED, (_event, data) => {
      loaded += data.frag.stats.loaded;
      onBytes?.(loaded);
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      started = true;
      until = 0;
      clearRetry();
      void video.play().catch(() => {});
    });
    hls.loadSource(url);
    hls.attachMedia(video);
  };

  const playNative = () => {
    if (gone || failed) return;
    video.src = url;
    video.load();
    void video.play().catch(() => {});
    // Safari reports a missing playlist as a media error and then stops trying.
    video.onerror = () => retryAfter(playNative);
    video.oncanplay = () => {
      started = true;
      until = 0;
      clearRetry();
    };
  };

  // hls.js wherever the browser has MediaSource, native only where it has not (an iPhone before
  // iOS 17.1). Chrome's own HLS player starts at the newest segment and leaps ahead when it falls
  // behind, which skips a card's footage and ignores the settings here.
  void startHls();

  return () => {
    gone = true;
    until = 0;
    clearRetry();
    player?.destroy();
    player = undefined;
  };
}
