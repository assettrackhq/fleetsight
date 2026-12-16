// What can be done with a recording: stop it while it runs, then save it to the library or
// discard it; an event is made from the library. The same controls beside the cameras and in the sidebar.

import { SECOND_MS } from '@fleetsight/contract';
import { useEffect, useState } from 'react';
import { Circle, Pause, Play, Square, X } from '@/components/icons';
import { Link } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { mmss } from '@/format';
import { rememberReturn } from '@/lib/back';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import {
  AUTO_STOP_MS,
  decide,
  extend,
  forget,
  longestRecording,
  pause,
  type Rec,
  ranFor,
  resume,
  stop,
  untime,
} from './recording';

function useNow(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const tick = window.setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => window.clearInterval(tick);
  }, [on]);
  return now;
}

const PILL =
  'inline-flex h-7 shrink-0 items-stretch overflow-hidden rounded-md border border-danger/40 bg-danger/10 text-label font-medium';
// Each part fills the pill's height, so its hover reads like a picked option in a segmented control.
const PART =
  'flex h-full items-center gap-1.5 rounded-inner px-2 transition-colors hover:bg-danger/15 disabled:opacity-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring';

/**
 * One pill, like the camera chips beside it: the time left (a click offers to remove the timer),
 * one more minute, and stop. Without its timer it shows how long it has run, then stop.
 */
export function RecordingTimer({ rec }: { rec: Rec }) {
  const now = useNow(rec.endedAt === null);
  const [asking, setAsking] = useState(false);
  const capped =
    rec.liveAt !== null && rec.until !== null && rec.until >= rec.liveAt + longestRecording();
  if (asking)
    return (
      <span className={cn(PILL, 'items-center pl-2')}>
        <span className="mr-1 text-foreground">{m.parts_dialog_remove_timer()}</span>
        <button
          type="button"
          className={cn(PART, 'text-danger')}
          onClick={() => {
            untime(rec.key);
            setAsking(false);
          }}
        >
          {m.common_button_remove()}
        </button>
        <button
          type="button"
          className={cn(PART, 'text-muted-foreground hover:text-foreground')}
          onClick={() => setAsking(false)}
        >
          {m.parts_button_keep()}
        </button>
      </span>
    );
  const held = rec.pausedAt !== null;
  const dot = <Circle className={cn('size-2.5 fill-current', !held && 'animate-pulse')} />;
  const left = held ? (rec.left ?? AUTO_STOP_MS) : rec.until ? rec.until - now : AUTO_STOP_MS;
  return (
    <span className={cn(PILL, held && 'border-border bg-muted')}>
      {rec.timed ? (
        <>
          <button
            type="button"
            onClick={() => setAsking(true)}
            title={m.parts_tip_remove_timer()}
            className={cn(PART, 'text-danger')}
          >
            {dot}
            <span className="tabular-nums">−{mmss(Math.max(0, left))}</span>
          </button>
          <button
            type="button"
            onClick={() => extend(rec.key)}
            disabled={rec.until === null || capped || held}
            title={m.parts_tip_one_more_minute()}
            className={cn(PART, 'text-foreground')}
          >
            <span className="@max-[24rem]:hidden">{m.parts_button_one_more_minute()}</span>
            <span className="@min-[24rem]:hidden">+1</span>
          </button>
        </>
      ) : (
        <span className="flex h-full items-center gap-1.5 px-2 text-danger">
          {dot}
          <span className="tabular-nums">{mmss(ranFor(rec, now))}</span>
        </span>
      )}
      <button
        type="button"
        onClick={() => (held ? resume(rec.key) : pause(rec.key))}
        aria-label={held ? m.parts_tip_resume_recording() : m.parts_tip_pause_recording()}
        title={held ? m.parts_tip_resume_recording() : m.parts_tip_pause_recording()}
        className={cn(PART, held ? 'text-foreground' : 'text-danger')}
      >
        {held ? (
          <Play className="size-3 fill-current" />
        ) : (
          <Pause className="size-3 fill-current" />
        )}
      </button>
      <button
        type="button"
        onClick={() => stop(rec.key)}
        aria-label={m.parts_tip_stop_recording()}
        title={m.parts_tip_stop_recording()}
        className={cn(PART, 'text-danger')}
      >
        <Square className="size-3 fill-current" />
      </button>
    </span>
  );
}

/** After the last camera went off: the choice, then what came of it. */
export function RecordingEnded({ rec, className }: { rec: Rec; className?: string }) {
  const box = cn(
    'basis-full space-y-2 rounded-md border border-border bg-card px-3 py-2 text-label',
    className,
  );
  const close = (
    <button
      type="button"
      onClick={() => forget(rec.key)}
      aria-label={m.common_button_close()}
      className="ml-auto grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground"
    >
      <X className="size-3" />
    </button>
  );
  // A discarded recording leaves nothing to say.
  if (rec.outcome?.at === 'discarded') return null;
  if (rec.outcome)
    return (
      <div className={cn(box, 'flex items-center gap-2 space-y-0')}>
        <span>
          {rec.outcome.at === 'event' ? (
            <>
              {m.parts_text_saved_as_event()}{' '}
              <Link
                to={`/events/${rec.outcome.eventId}`}
                onClick={rememberReturn}
                className="font-medium text-accent hover:underline"
              >
                {m.parts_button_open_it()}
              </Link>
            </>
          ) : rec.outcome.at === 'library' ? (
            m.parts_text_saved_to_library()
          ) : (
            m.parts_text_discarded()
          )}
        </span>
        {close}
      </div>
    );
  return (
    <div className={box}>
      <p>
        {rec.unitName} · {mmss((rec.endedAt ?? Date.now()) - (rec.liveAt ?? rec.startedAt))}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="accent"
          disabled={rec.busy}
          onClick={() => void decide(rec.key, 'library')}
        >
          {m.common_button_save()}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-danger!"
          disabled={rec.busy}
          onClick={() => void decide(rec.key, 'discard')}
        >
          {m.parts_button_discard()}
        </Button>
      </div>
      {rec.problem ? <p className="text-danger">{rec.problem}</p> : null}
    </div>
  );
}

/** Save or discard, small enough to sit where the timer was. */
export function RecordingChoice({ rec }: { rec: Rec }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <Button
        size="sm"
        variant="accent"
        disabled={rec.busy}
        onClick={() => void decide(rec.key, 'library')}
      >
        {m.common_button_save()}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="text-danger!"
        disabled={rec.busy}
        onClick={() => void decide(rec.key, 'discard')}
      >
        {m.parts_button_discard()}
      </Button>
    </span>
  );
}
