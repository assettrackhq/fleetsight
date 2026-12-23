// One tile of the live wall, and the empty slot that asks which camera to put in it.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ApiError, api, type Unit } from '@/api';
import { Tool } from '@/components/domain/chrome';
import { Stream } from '@/components/domain/Player';
import { X } from '@/components/icons';
import { Dot } from '@/components/ui/badge';
import { CloseButton } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { channelName } from '@/domain/channels';
import { cameraTone } from '@/domain/meta';
import { SECOND_MS } from '@/domain/time';
import { ago, size } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import {
  fromCard,
  isSd,
  KEEPALIVE_MS,
  openStream,
  recorded,
  setQuality,
  viewing,
} from './recording';
import { UnitVehicle } from './vehicle-icon';

/** All a picture needs to be fetched: the saved wall layout carries more, the tile reads neither. */
type TileRef = { vehicleId: string; channel: number };

/// Why a tile has no picture: the fault code the live route names, or the refusal as it came.
type Failure = { text: string; fault?: string };

/// A camera that is away or quiet is a state, not an error, and reads as plainly as Paused does.
const SAID: Record<string, string> = {
  offline: m.common_badge_offline(),
  quiet: m.parts_text_not_answering(),
};

const failureOf = (why: Error): Failure => ({
  text: why.message,
  fault: why instanceof ApiError ? why.fault : undefined,
});

/** A stream player gave up on its first start: say quiet, and restart a card (it has no keepalive). */
export const streamGaveUp = (from?: string): { failure: Failure; restart: boolean } => ({
  failure: { text: m.parts_text_not_answering(), fault: 'quiet' },
  restart: from !== undefined,
});

/** Where a picture would be while there is none: the same box, whatever the reason. */
function Slot({ fill, tone, children }: { fill: boolean; tone?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'grid w-full place-items-center bg-muted/40 px-4 text-center text-label',
        fill ? 'h-full' : 'aspect-video',
        tone ?? 'text-muted-foreground',
      )}
    >
      {children}
    </div>
  );
}

export function LiveTile({
  tile,
  unit,
  paused: asked,
  onClose,
  compact = false,
  onLive,
  recording = false,
  label,
  tools,
  className,
  fill = false,
  from,
  onTime,
}: {
  /** Off the camera's card from this moment instead of live: the playback's own player. */
  from?: string;
  /** A card's moment on screen and how far it has loaded, as times of day in ms. */
  onTime?: (played: number, loaded: number) => void;
  /** Takes the box it is given instead of keeping 16:9, as in a window sized by hand. */
  fill?: boolean;
  /** What the picture is named over it, in place of the channel alone. */
  label?: string;
  /** More buttons on the picture, left of the close cross. */
  tools?: ReactNode;
  className?: string;
  /** Which picture this is. The stored layout's own tile shape is the contract's, not this one. */
  tile: TileRef;
  unit: Unit | null;
  paused: boolean;
  onClose: () => void;
  /** Beside the unit card: the picture alone, its channel named over it, no footer to scroll past. */
  compact?: boolean;
  /** Told when the picture starts and when it stalls: recording waits for real footage. */
  onLive?: (live: boolean) => void;
  /** This camera is being recorded: closing it is stopping the recording, a red square. */
  recording?: boolean;
}) {
  // A tab out of sight stops its streams: nobody sees them, and the camera's upload is paid for.
  const hidden = useHidden();
  const paused = asked || hidden;
  const [failed, setFailed] = useState<Failure | null>(null);
  const [playing, setPlaying] = useState(false);
  const [held, setHeld] = useState(false);
  const [got, setGot] = useState(0);
  // SD, the camera's light sub stream, is where a view starts; HD, its main one, on request.
  const [sd, setSd] = useState(() => isSd(tile.vehicleId, tile.channel));
  // A card is ordered again from where its picture has got to, as far as the player knows.
  const [at, setAt] = useState(from);
  // A card whose first start gave up is ordered again with a fresh player.
  const [restarts, setRestarts] = useState(0);
  // A switch that outlives the picture must not order a stream nothing is left to stop.
  const active = useRef(!paused && !failed);
  active.current = !paused && !failed;
  useEffect(() => {
    active.current = !paused && !failed;
    return () => {
      active.current = false;
    };
  }, [paused, failed]);
  const box = useRef<HTMLDivElement>(null);
  const card = (): { was: string; from: string } | undefined => {
    if (!at) return undefined;
    const played = box.current?.querySelector('video')?.currentTime ?? 0;
    const next = new Date(Date.parse(at) + Math.round(played) * SECOND_MS).toISOString();
    return { was: at, from: next };
  };
  // The player starts over only once the new stream is asked for: sooner, it replays the old
  // stream's last segments and the switch looks like it did nothing.
  const switchTo = (next: boolean) => {
    const moved = card();
    void setQuality(tile.vehicleId, tile.channel, next, moved, () => active.current)
      .then(() => {
        // The chosen quality is stored by now, so the address follows it even on a stopped tile.
        setSd(next);
        if (moved) setAt(moved.from);
        if (active.current) setFailed(null);
      })
      .catch((why: Error) => {
        if (active.current) setFailed(failureOf(why));
      });
  };
  useDialOut(tile, paused, setFailed, from, at, restarts);
  // The player is gone with the picture: state it held belongs to no stream now.
  useEffect(() => {
    if (!paused && !failed) return;
    setHeld(false);
    setPlaying(false);
    setGot(0);
  }, [paused, failed]);

  return (
    <Card
      className={cn(
        'group relative overflow-hidden p-0',
        fill && 'h-full rounded-none border-0',
        className,
      )}
    >
      {paused || failed ? (
        <Blank paused={paused} failed={failed} fill={fill} />
      ) : (
        // The same player is kept across a quality switch, so full screen survives it; the query
        // only makes the address new, which is what restarts the stream.
        // Holds the player and the moment its card starts at, so a switch or a seek from the
        // playback's lane can read and move the picture by the card's own time.
        <div ref={box} data-from={at} className="contents">
          <Stream
            quality={{
              sd,
              onToggle: () => switchTo(!sd),
            }}
            url={`/v1/live/${tile.vehicleId}/${tile.channel}/index.m3u8?q=${sd ? 'sd' : 'hd'}${at ? `&from=${encodeURIComponent(at)}` : ''}`}
            onLive={(yes) => {
              setPlaying(yes);
              onLive?.(yes);
            }}
            onHeld={setHeld}
            onBytes={setGot}
            onFail={() => {
              if (!active.current) return;
              const next = streamGaveUp(from);
              setFailed(next.failure);
              if (next.restart) setRestarts((n) => n + 1);
            }}
            fromStart={at !== undefined}
            onTime={
              at === undefined
                ? undefined
                : (played, loaded) =>
                    onTime?.(
                      Date.parse(at) + played * SECOND_MS,
                      Date.parse(at) + loaded * SECOND_MS,
                    )
            }
            name={`${unit?.name ?? tile.vehicleId}-${channelName(unit, tile.channel)}`}
            actions={
              <span className="flex gap-1.5">
                {tools}
                <Tool
                  label={recording ? m.parts_tip_stop_recording() : m.common_button_close()}
                  onClick={onClose}
                >
                  <X className="size-4" />
                </Tool>
              </span>
            }
            className={cn('w-full bg-media-backdrop', fill ? 'h-full' : 'aspect-video')}
          />
        </div>
      )}
      {compact ? (
        <span className="pointer-events-none absolute top-1.5 left-1.5 flex max-w-[calc(100%-0.75rem)] items-center gap-1.5 rounded-md bg-media-scrim/55 px-1.5 py-0.5 text-caption font-medium text-media-ink">
          <TileState paused={paused || held} playing={playing} recording={recording} />
          <span className="truncate">{label ?? channelName(unit, tile.channel)}</span>
          {got > 0 ? (
            <span className="tabular-nums shrink-0 text-media-ink/60">{size(got)}</span>
          ) : null}
        </span>
      ) : null}
      <div className={cn('flex items-center gap-2 px-3 py-2', compact && 'hidden')}>
        {unit ? <UnitVehicle unit={unit} camera /> : <Dot tone={cameraTone(false)} />}
        <span className="min-w-0 truncate text-body font-medium">
          {unit?.name ?? tile.vehicleId}
        </span>
        <span className="text-label text-muted-foreground">{channelName(unit, tile.channel)}</span>
        <span className="ml-auto text-caption text-muted-foreground">{seenText(unit)}</span>
      </div>
      {/* Without a picture there is no bar on it to close from. */}
      {paused || failed ? (
        <CloseButton small onClose={onClose} className="absolute top-1 right-1" />
      ) : null}
    </Card>
  );
}

/** What stands where the picture would be: Paused, or why the stream could not start. */
function Blank({
  paused,
  failed,
  fill,
}: {
  paused: boolean;
  failed: Failure | null;
  fill: boolean;
}) {
  if (paused || !failed) return <Slot fill={fill}>{m.parts_badge_paused()}</Slot>;
  const said = SAID[failed.fault ?? ''];
  return (
    <Slot fill={fill} tone={said ? undefined : 'text-danger'}>
      {said ?? failed.text}
    </Slot>
  );
}

function seenText(unit: Unit | null) {
  if (unit?.connected) return m.parts_badge_online();
  const last = unit?.lastActiveAt ?? unit?.lastSeenAt;
  return last ? ago(last) : m.parts_badge_never_seen();
}

/** Asking the camera to dial out, and saying so again before the gateway's idle timeout. */
function useDialOut(
  tile: TileRef,
  paused: boolean,
  setFailed: (why: Failure | null) => void,
  from?: string,
  at?: string,
  restarts = 0,
) {
  // The card's moment it is playing from now: a quality switch orders it again from further on.
  const now = useRef(at);
  now.current = at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: restarts is the card's reload trigger
  useEffect(() => {
    if (paused) return;
    let live = true;
    // Off the card: asked once, for its ten minutes, and stopped by naming the moment it plays from.
    if (from) {
      // A recorded camera's playback order arms its file: the gateway starts it as the camera dials.
      const record = recorded(tile.vehicleId, tile.channel);
      fromCard(tile.vehicleId, tile.channel, 'playing');
      openStream(tile.vehicleId, tile.channel, { from: now.current, record })
        .then(() => live && setFailed(null))
        .catch((why: Error) => live && setFailed(failureOf(why)));
      return () => {
        live = false;
        fromCard(tile.vehicleId, tile.channel, null);
        const channel = tile.channel;
        void api
          .post(`/live/${tile.vehicleId}`, { channel, from: now.current, stop: true })
          .catch(() => {});
      };
    }
    viewing(tile.vehicleId, tile.channel, 1);
    const open = () =>
      openStream(tile.vehicleId, tile.channel)
        .then(() => live && setFailed(null))
        .catch((why: Error) => live && setFailed(failureOf(why)));
    void open();
    const beat = window.setInterval(open, KEEPALIVE_MS);
    return () => {
      live = false;
      window.clearInterval(beat);
      viewing(tile.vehicleId, tile.channel, -1);
    };
  }, [tile.vehicleId, tile.channel, paused, setFailed, from, restarts]);
}

function TileState({
  paused,
  playing,
  recording,
}: {
  paused: boolean;
  playing: boolean;
  recording: boolean;
}) {
  if (paused || !playing)
    return (
      <span className="shrink-0 text-media-ink/70">
        {paused ? m.parts_badge_paused() : m.parts_badge_connecting_now()}
      </span>
    );
  const tone = recording ? 'danger' : 'success';
  return (
    <span
      className={cn('flex shrink-0 items-center gap-1', recording ? 'text-danger' : 'text-success')}
    >
      <Dot tone={tone} className="animate-pulse" />
      {recording ? m.parts_badge_rec() : m.parts_badge_live()}
    </span>
  );
}

function useHidden() {
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden');
  useEffect(() => {
    const on = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return hidden;
}
