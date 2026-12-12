// A camera played over the install's HLS playlist, live or from its SD card. The gateway closes a
// stream nobody asks about, so it is asked again on a beat for as long as a view holds it.
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, type StyleProp, View, type ViewStyle } from 'react-native';
import { ApiError, endpoint, refusal, send } from '@/api/client';
import { useWatching } from '@/api/hooks';
import type { LiveBody } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { FIXED, SPACE } from '@/theme';
import { Icon, Tap, Txt } from '@/ui';

export interface Stream {
  vehicleId: string;
  channel: number;
  hd?: boolean;
  /** An ISO moment: the SD card played from then, in the same playlist. */
  from?: string | null;
}

export type LivePhase =
  | { state: 'starting' }
  | { state: 'playing'; uri: string }
  | { state: 'refused'; error: string };

/** A wait that ends early, without an error, when `signal` aborts. */
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', end);
      done();
    };
    const timer = setTimeout(end, ms);
    signal?.addEventListener('abort', end);
  });

const stopped = () => new ApiError(0, 'The view was closed.');

/**
 * A camera still dialling in answers 502 or 409; it is asked again a few times before giving up.
 * Once `signal` aborts the request in flight is cut off and no further ask is made. An ask whose
 * answer had already arrived resolves all the same, so the caller must still stop the stream.
 */
export async function openLive(
  base: string,
  vehicleId: string,
  body: LiveBody,
  signal?: AbortSignal,
): Promise<void> {
  for (let left = LIMITS.startTries; ; left--) {
    if (signal?.aborted) throw stopped();
    let answer: Response;
    try {
      answer = await send(base, 'post', '/v1/live/{vehicleId}', {
        params: { vehicleId },
        body,
        signal,
      });
    } catch (reason) {
      throw signal?.aborted ? stopped() : reason;
    }
    if (answer.ok) return;
    if (left <= 1 || (answer.status !== 502 && answer.status !== 409))
      throw new ApiError(answer.status, await refusal(answer));
    await pause(LIMITS.startAgainMs, signal);
  }
}

// The stop names a channel, not a viewer: the grid, the unit's header and the live screen may hold
// the same channel in turn, and the one let go must not cut off the one that took it. A stop waits
// out a grace period and is dropped if anyone holds the channel again by then.
const holders = new Map<string, number>();

const hold = (key: string) => holders.set(key, (holders.get(key) ?? 0) + 1);

const release = (key: string, stop: () => void) => {
  const left = (holders.get(key) ?? 1) - 1;
  if (left > 0) {
    holders.set(key, left);
    return;
  }
  holders.delete(key);
  setTimeout(() => {
    if (!holders.has(key)) stop();
  }, LIMITS.stopGraceMs);
};

function useLive({ vehicleId, channel, hd = false, from = null }: Stream, on = true) {
  const { base, lost } = useSession();
  const watching = useWatching();
  const [phase, setPhase] = useState<LivePhase>({ state: 'starting' });
  const [turn, setTurn] = useState(0);
  const live = on && watching;

  // biome-ignore lint/correctness/useExhaustiveDependencies: bumping turn is what retry() does
  useEffect(() => {
    if (!live) return;
    const gone = new AbortController();
    const key = `${vehicleId}:${channel}`;
    const stop = () => {
      void send(base, 'post', '/v1/live/{vehicleId}', {
        params: { vehicleId },
        body: { channel, stop: true },
      }).catch(() => undefined);
    };
    // An open that lands after the view left is not covered by the grace-period stop, which may
    // already have run; a view that took the channel since keeps it.
    const stray = () => {
      if (gone.signal.aborted && !holders.has(key)) stop();
    };
    const body: LiveBody = from ? { channel, sub: !hd, from } : { channel, sub: !hd };
    const uri = endpoint(
      base,
      '/v1/live/{vehicleId}/{channel}/{file}',
      { vehicleId, channel, file: 'index.m3u8' },
      { q: hd ? 'hd' : 'sd', from: from ?? undefined },
    );
    hold(key);
    setPhase({ state: 'starting' });
    openLive(base, vehicleId, body, gone.signal).then(
      () => {
        if (gone.signal.aborted) return stray();
        setPhase({ state: 'playing', uri });
      },
      (reason: unknown) => {
        // An abort mid-flight may still have reached the server and started the stream.
        if (gone.signal.aborted) return stray();
        if (reason instanceof ApiError && reason.status === 401) return lost();
        setPhase({
          state: 'refused',
          error: reason instanceof Error ? reason.message : String(reason),
        });
      },
    );
    const beat = setInterval(
      () =>
        void openLive(base, vehicleId, body, gone.signal).then(
          () => stray(),
          () => undefined,
        ),
      LIMITS.keepaliveMs,
    );
    return () => {
      gone.abort();
      clearInterval(beat);
      release(key, stop);
    };
  }, [base, vehicleId, channel, hd, from, live, lost, turn]);

  return { phase, retry: useCallback(() => setTurn((n) => n + 1), []) };
}

function Player({ uri, muted, controls }: { uri: string; muted: boolean; controls: boolean }) {
  const { headers } = useSession();
  const source = useMemo(() => ({ uri, headers }), [uri, headers]);
  const player = useVideoPlayer(source, (ready) => {
    ready.muted = muted;
    ready.play();
  });
  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);
  return (
    <VideoView
      player={player}
      style={{ flex: 1 }}
      nativeControls={controls}
      contentFit={controls ? 'contain' : 'cover'}
      allowsPictureInPicture={controls}
      fullscreenOptions={{ enable: controls }}
    />
  );
}

export interface LiveViewProps {
  stream: Stream;
  /** Off when the view is on screen but should not cost the camera's SIM anything. */
  on?: boolean;
  muted?: boolean;
  /** The system's own transport bar, for the full-screen view; a tile has none. */
  controls?: boolean;
  /** Drawn while the stream is not playing: a tile's status, a header's name. */
  idle?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function LiveView({
  stream,
  on = true,
  muted = true,
  controls = false,
  idle,
  style,
}: LiveViewProps) {
  const { phase, retry } = useLive(stream, on);
  const playing = on && phase.state === 'playing';
  // Video is drawn on black whatever the theme, as every player on the phone draws it. A view with
  // nothing playing yet is the dark grey of a photo still loading, so a grid of them on a black page
  // still shows where one tile ends.
  return (
    <View
      style={[{ backgroundColor: playing ? FIXED.ground : FIXED.still, overflow: 'hidden' }, style]}
    >
      {playing ? (
        <Player uri={phase.uri} muted={muted} controls={controls} />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: SPACE.sm }}>
          {!on ? (
            idle
          ) : phase.state === 'refused' ? (
            <Tap onPress={retry} label="Try the camera again">
              <View style={{ alignItems: 'center', gap: SPACE.xs, padding: SPACE.md }}>
                <Icon name="video.slash.fill" size={22} colour={FIXED.inkDim} />
                <Txt
                  face="footnote"
                  align="center"
                  style={{ color: FIXED.inkDim }}
                  numberOfLines={3}
                >
                  {phase.error}
                </Txt>
                <Txt face="footnote" weight="600" style={{ color: FIXED.ink }}>
                  Try again
                </Txt>
              </View>
            </Tap>
          ) : (
            <ActivityIndicator color={FIXED.ink} />
          )}
        </View>
      )}
    </View>
  );
}
