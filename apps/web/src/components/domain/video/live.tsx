// What a unit shows live, the same on the wall and in the unit's pane: a bar of its cameras with
// the recording's timer, or Save and Discard once it stops, and the cameras that are on.

import { type HTMLAttributes, type ReactNode, useState } from 'react';
import type { Unit } from '@/api';
import { RecordingChoice, RecordingTimer } from '@/components/domain/RecordingControls';
import { footage, type Rec } from '@/components/domain/recording';
import { LiveTile } from '@/components/domain/tiles';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Video } from '@/components/icons';
import { Badge, Dot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { usableChannels } from '@/domain/channels';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export function UnitLive({
  unit,
  channels,
  rec,
  ended,
  mayRecord,
  full = false,
  paused = false,
  fill = false,
  bar,
  extra,
  named = false,
  from,
  onTime,
  onCamera,
  onCameras,
  pair = false,
}: {
  /** Several cameras started at once: before a recording, chips pick a set that one question asks
   * about, as Playback starts its cards together from one moment. */
  onCameras?: (channels: number[]) => void;
  /** Two cameras side by side at 16:9, in a pane too narrow to be sized by hand. */
  pair?: boolean;
  /** Each card's moment on screen and how far it has loaded, as times of day in ms. */
  onTime?: (channel: number, played: number, loaded: number) => void;
  /** The cameras play their cards from this moment instead of live, as in Playback. */
  from?: string;
  unit: Unit;
  channels: number[];
  rec: Rec | null;
  /** A recording of this unit that stopped and waits to be saved or discarded. */
  ended: Rec | null;
  mayRecord: boolean;
  /** No room for more cameras: chips that would add one are off. */
  full?: boolean;
  paused?: boolean;
  /** Cameras share the box they are given, as in a window sized by hand; otherwise each is 16:9. */
  fill?: boolean;
  /** More on the bar itself, such as what makes it a drag handle. */
  bar?: HTMLAttributes<HTMLElement>;
  /** A button at the end of the bar. */
  extra?: ReactNode;
  /** The unit's name leads the bar: on the wall, where nothing else says whose window it is. */
  named?: boolean;
  onCamera: (channel: number) => void;
}) {
  const cols = fill || pair ? Math.min(Math.max(channels.length, 1), 2) : 1;
  // The first camera on starts a recording for someone who may record, so it is asked for first.
  const [asked, setAsked] = useState<number[]>([]);
  const recording = rec !== null;
  // A pending pick belongs to the unit on screen and is dropped once a recording starts.
  const [scope, setScope] = useState({ unit: unit.id, recording });
  if (scope.unit !== unit.id || scope.recording !== recording) {
    setScope({ unit: unit.id, recording });
    if (asked.length > 0) setAsked([]);
  }
  const askedNames = usableChannels(unit)
    .filter((c) => asked.includes(c.n))
    .map((c) => c.name)
    .join(', ');
  const pick = (n: number) =>
    setAsked((was) =>
      !onCameras ? [n] : was.includes(n) ? was.filter((x) => x !== n) : [...was, n].sort(),
    );
  return (
    <>
      {/* Measured by its own width: narrow, cameras go by number and the bar stays one line. */}
      <header {...bar} className={cn('@container shrink-0', bar?.className)}>
        <div className="flex items-center gap-1.5 py-1.5 pr-1.5 pl-3">
          {named ? (
            <>
              <UnitVehicle unit={unit} size={16} />
              <span className="mr-1 min-w-0 truncate text-body font-medium">{unit.name}</span>
            </>
          ) : null}
          {unit.connected ? null : (
            <Badge tone="danger" className="shrink-0">
              {m.common_badge_offline()}
            </Badge>
          )}
          {usableChannels(unit).map((c) => {
            const on = channels.includes(c.n);
            const picked = on || (!rec && asked.includes(c.n));
            // Red only while it is written: a camera merely watched, or picked, is selected.
            const recorded = on && rec !== null;
            return (
              <button
                key={c.n}
                type="button"
                title={c.name}
                aria-label={c.name}
                aria-pressed={picked}
                disabled={!on && (full || !unit.connected)}
                onClick={() => (mayRecord && !on && !rec ? pick(c.n) : onCamera(c.n))}
                className={cn(
                  'inline-flex h-control-sm shrink-0 items-center gap-1.5 rounded-md border px-2 text-label @max-[24rem]:px-1.5 transition-colors disabled:opacity-50 pointer-coarse:h-11',
                  recorded
                    ? 'border-border text-foreground'
                    : picked
                      ? 'border-accent/40 bg-accent/10 text-accent'
                      : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {/* Still: the timer beside them already pulses. */}
                {recorded ? (
                  <Dot tone="danger" className="size-2" />
                ) : (
                  <Video className="size-3.5" />
                )}
                <span className="@max-[24rem]:hidden">{c.name}</span>
                <span className="tabular-nums @min-[24rem]:hidden">{c.n}</span>
              </button>
            );
          })}
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {rec ? <RecordingTimer rec={rec} /> : ended ? <RecordingChoice rec={ended} /> : null}
            {extra}
          </span>
        </div>
      </header>
      {asked.length > 0 && !rec ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/40 py-1.5 pr-1.5 pl-3 text-label">
          <span className="min-w-0 flex-1">
            {m.monitoring_text_request_recording({
              camera: askedNames || m.monitoring_text_this_camera(),
            })}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setAsked([])}>
            {m.common_button_cancel()}
          </Button>
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              setAsked([]);
              if (onCameras) onCameras(asked);
              else if (asked[0] !== undefined) onCamera(asked[0]);
            }}
          >
            {m.monitoring_button_record()}
          </Button>
        </div>
      ) : null}
      {channels.length > 0 ? (
        <div
          className={cn('grid gap-1 bg-media-backdrop p-1 pt-0', fill && 'min-h-0 flex-1')}
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {channels.map((n) => (
            <div key={n} className="min-h-0 min-w-0">
              <LiveTile
                tile={{ vehicleId: unit.id, channel: n }}
                from={from}
                onTime={onTime && ((played, loaded) => onTime(n, played, loaded))}
                unit={unit}
                // A paused recording pauses the pictures too: nothing streams until it resumes.
                paused={paused || (rec?.pausedAt ?? null) !== null}
                recording={rec !== null}
                onLive={rec ? (yes) => yes && footage(unit.id) : undefined}
                onClose={() => onCamera(n)}
                compact
                fill={fill}
                className="rounded-none border-0"
              />
            </div>
          ))}
        </div>
      ) : fill ? (
        <div className="min-h-0 flex-1 bg-media-backdrop" />
      ) : null}
    </>
  );
}
