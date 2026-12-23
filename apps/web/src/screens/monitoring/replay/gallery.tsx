// What the server keeps of a unit over the playback's period, newest first: stills taken here or
// anywhere, live recordings and footage pulled off the card. The one picked is drawn large, a still
// as a picture and a clip played from storage, so watching it again asks nothing of the camera.

import { SECOND_MS } from '@routly/contract';
import { useEffect, useState } from 'react';
import { allMedia, type Media, type MediaPage, type Unit, useLoad } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { Frames } from '@/components/domain/Frames';
import { Clip, SyncedClips } from '@/components/domain/Player';
import { filesOf, many, storyTitle } from '@/components/domain/story-media';
import { ImageOff, Loader2 } from '@/components/icons';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { channelName } from '@/domain/channels';
import type { Period } from '@/domain/period';
import { atExact } from '@/format';
import { m } from '@/paraglide/messages.js';
import { ScrollFade } from '../../events/ScrollFade';

/** How long to wait before asking again while the camera is still sending an earlier picture. */
const BUSY_RETRY_MS = 2 * SECOND_MS;
const BUSY_TRIES = 10;

/** The one list the gallery and the unit's lane both read, so a reload refreshes both. */
export const keptPath = (unitId: string, period: Period) =>
  `/media?unit=${unitId}&from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}&pageSize=${PAGE_SIZE.period}`;

type Asked = { at: number; channel: number };
type State = { kind: 'loading' | 'none' | 'error'; error?: string } | null;

type GalleryProps = {
  unit: Unit;
  period: Period;
  /** The whole second and the channel a still was last asked for; null before anything was. */
  asked: Asked | null;
  /** The story drawn large; null is the newest. */
  shown: string | null;
  /** A story picked, and its moment for the clock. */
  onShow: (id: string, at: number) => void;
};

export function Gallery(props: GalleryProps) {
  // Another unit or period is another list, not the previous one's kept until this one lands.
  return <GalleryBody key={keptPath(props.unit.id, props.period)} {...props} />;
}

function GalleryBody({ unit, period, asked, shown, onShow }: GalleryProps) {
  const { data, error, reload } = useLoad<MediaPage>(
    keptPath(unit.id, period),
    undefined,
    undefined,
    allMedia,
  );
  const items = (data?.media ?? [])
    .filter((item) => item.status !== 'gone')
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const state = useStill(unit.id, asked, reload);

  // The still the camera sent is a row once the list is read again: it is shown as soon as it is.
  const made = asked && items.find((item) => isStill(item, asked));
  // biome-ignore lint/correctness/useExhaustiveDependencies: the row turning up is the trigger
  useEffect(() => {
    if (made && asked) onShow(made.id, asked.at);
  }, [made?.id]);

  const mine = items.find((item) => item.id === shown) ?? items[0] ?? null;
  if (!data) return error ? <Problem error={error} /> : <Loading />;
  if (!mine && !state)
    return <p className="text-label text-muted-foreground">{m.monitoring_empty_nothing_kept()}</p>;
  const big =
    state?.kind === 'none' ? (
      <EmptyState icon={<ImageOff />} title={m.monitoring_empty_no_frame()} />
    ) : state?.kind === 'error' ? (
      <Problem error={state.error ?? null} />
    ) : state?.kind === 'loading' ? (
      <Loading />
    ) : mine ? (
      <Large key={mine.id} item={mine} unit={unit} />
    ) : null;
  return (
    <>
      <Problem error={error} />
      {big}
      {items.length > 1 ? (
        <ScrollFade className="flex gap-1.5 pb-1">
          {items.map((item) => (
            <button
              type="button"
              key={item.id}
              title={titleOf(item)}
              aria-label={titleOf(item)}
              aria-pressed={item === mine && !state}
              onClick={() => onShow(item.id, Date.parse(item.startedAt))}
              className="w-20 shrink-0 overflow-hidden rounded-md opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:opacity-100 aria-pressed:ring-2 aria-pressed:ring-accent"
            >
              <Frames files={filesOf(item).slice(0, 1)} />
            </button>
          ))}
        </ScrollFade>
      ) : null}
    </>
  );
}

function Large({ item, unit }: { item: Media; unit: Unit }) {
  if (item.kind === 'photo')
    return (
      <img
        src={`/v1/media/${item.id}/file`}
        alt={titleOf(item)}
        title={titleOf(item)}
        className="aspect-video w-full rounded-lg border border-border bg-media-backdrop object-contain"
      />
    );
  if (many(item))
    return (
      <SyncedClips
        parts={filesOf(item).map((f) => ({
          id: f.id,
          src: `/v1/media/${f.id}/file`,
          startedAt: f.startedAt,
          label: f.channel === null ? '' : channelName(unit, f.channel),
        }))}
      />
    );
  return (
    <Clip
      src={`/v1/media/${item.id}/file`}
      startedAt={item.startedAt}
      className="overflow-hidden rounded-lg"
    />
  );
}

function Loading() {
  return (
    <div className="grid aspect-video w-full place-items-center rounded-lg border border-border bg-muted/40">
      <Loader2 className="size-5 animate-spin text-muted-foreground" />
    </div>
  );
}

const titleOf = (item: Media) =>
  m.common_tip_event_at({ event: storyTitle(item), time: atExact(item.startedAt) });

const isStill = (item: Media, asked: Asked) =>
  item.kind === 'photo' &&
  item.channel === asked.channel &&
  Date.parse(item.startedAt) === asked.at;

/** Asks the camera for the still and reads the list again once the server has kept it. */
function useStill(unitId: string, asked: Asked | null, reload: () => void): State {
  const [state, setState] = useState<State>(null);
  const key = asked === null ? null : `${unitId}/${asked.channel}/${asked.at}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` names everything asked
  useEffect(() => {
    if (asked === null) return setState(null);
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState({ kind: 'loading' });
    const at = encodeURIComponent(new Date(asked.at).toISOString());
    const fail = (e: Error) => alive && setState({ kind: 'error', error: e.message });
    const ask = async (tries: number) => {
      const res = await fetch(`/v1/vehicles/${unitId}/frame?channel=${asked.channel}&at=${at}`, {
        credentials: 'same-origin',
      });
      if (!alive) return;
      if (res.status === 429 && tries < BUSY_TRIES) {
        timer = setTimeout(() => void ask(tries + 1).catch(fail), BUSY_RETRY_MS);
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        if (alive)
          setState(
            res.status === 404
              ? { kind: 'none' }
              : { kind: 'error', error: body?.error ?? res.statusText },
          );
        return;
      }
      setState(null);
      reload();
    };
    void ask(0).catch(fail);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key]);
  return state;
}
