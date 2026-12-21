// Monitoring's third view: any units over any span on one clock. Every unit's track and its dot at
// the moment on a map, a bar per unit under the shared one, and the focused unit's camera and
// sensors beside the map. Every choice is in the address, so a found moment is a link.

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Me, TrackPoint, Unit, Zone } from '@/api';
import { TONES } from '@/charts/tones';
import { type Nav, type Span, useFollow } from '@/charts/zoom';
import { TrackMap } from '@/components/domain/maps';
import { PeriodField } from '@/components/domain/PeriodField';
import { UnitsField } from '@/components/domain/UnitsField';
import { PRESETS, resolve, UNIT_PRESETS, unitSpanOf } from '@/domain/period';
import { iso } from '@/domain/time';
import { usePlay } from '../../unit/chronology/player/play';
import { DetailWindow } from '../DetailWindow';
import type { MonitoringUrl } from '../url';
import { useLaneActs } from './acts';
import { FootageBar } from './footage';
import { type Loaded, UnitLane } from './lane';
import { LanesPanel } from './lanes';
import { useMapLayers } from './layers';
import { mergedTimes, secondOf, union, useRested } from './math';
import { FocusPane } from './pane';
import { UnitActs } from './tools';
import { sameCardWatch, seekCards, type Watch } from './watch';

const PICKS = UNIT_PRESETS.map((key) => ({
  key,
  label: PRESETS.find((p) => p.key === key)?.label ?? key,
}));
const NO_TRACK: TrackPoint[] = [];
/** Wide enough for two cameras side by side at 16:9. */
const PANE_W = 720;
/** A unit's hue by its place in the playback; past the fifth the hues come round again. */
const colorOf = (i: number) => TONES[i % TONES.length] ?? '';

export function PlaybackView({
  me,
  units,
  url,
  zones,
}: {
  me: Me;
  units: Unit[] | null;
  url: MonitoringUrl;
  zones?: Zone[];
}) {
  const { unitIds, focus, from, to, t: asked } = url.playback;
  // Written as its two ends, never as a preset, so a link names the same moments tomorrow.
  const period = useMemo(
    () =>
      unitSpanOf(new URLSearchParams({ from: from ?? '', to: to ?? '' }), new Date(), null).period,
    [from, to],
  );
  const presetKey =
    PICKS.find((p) => {
      const named = resolve(p.key);
      return named.from === period.from && named.to === period.to;
    })?.key ?? null;
  const span = useMemo(
    () => ({ from: Date.parse(period.from), to: Date.parse(period.to) }),
    [period.from, period.to],
  );

  // None picked is every unit, as the field says.
  const chosen = (units ?? []).filter((u) => unitIds.length === 0 || unitIds.includes(u.id));
  const ids = chosen.map((u) => u.id).join();
  const focused = chosen.find((u) => u.id === focus) ?? chosen[0] ?? null;

  const spanKey = `${period.from}|${period.to}`;
  const [lanes, setLanes] = useState<{ span: string; byId: Record<string, Loaded> }>(() => ({
    span: spanKey,
    byId: {},
  }));
  const onLoaded = useCallback(
    (id: string, loaded: Loaded) =>
      setLanes((all) => ({
        span: spanKey,
        byId: { ...(all.span === spanKey ? all.byId : {}), [id]: loaded },
      })),
    [spanKey],
  );
  // What the lanes of another span loaded is not this one's.
  const loadedById: Record<string, Loaded | undefined> = useMemo(
    () => (lanes.span === spanKey ? lanes.byId : {}),
    [lanes, spanKey],
  );
  const shown = useMemo(() => {
    return ids.split(',').flatMap((id, i) => {
      const loaded = loadedById[id];
      return loaded ? [{ id, i, ...loaded }] : [];
    });
  }, [ids, loadedById]);
  const times = useMemo(() => mergedTimes(shown.map((l) => l.times)), [shown]);
  // The shared bar: when any of the units was driving.
  const allTrips = useMemo(() => union(shown.flatMap((l) => l.trips)), [shown]);

  const [t, setT] = useState(() => {
    const at = Date.parse(asked ?? '');
    return Number.isNaN(at) ? span.from : at;
  });
  const now = Math.min(Math.max(t, span.from), span.to);
  // A frame's moment as a transition, as on a trip's playback: urgent, it held up every other update.
  // One rate, sixty times real time: an hour of driving in a minute.
  const { playing, setPlaying } = usePlay(
    times,
    now,
    (at) => startTransition(() => setT(at)),
    span.to,
  );
  // One window of time for the clock's bar, every lane and the sensors; zoomed, it pages along
  // with the clock as it plays.
  const [zoom, setZoom] = useState<Span | null>(null);
  const view = zoom ?? span;
  useFollow(now, view, span, setZoom);
  const nav: Nav = { whole: span, onView: setZoom };
  // How far the card being watched has loaded, from the moment it started.
  const [ahead, setAhead] = useState<{ unitId: string; from: number; to: number } | null>(null);
  // Another span starts at its beginning, unless the moment is inside it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new span resets it
  useEffect(() => {
    setT((at) => (at >= span.from && at <= span.to ? at : span.from));
    setPlaying(false);
    setZoom(null);
    setAhead(null);
  }, [span]);
  const rested = useRested(now, playing);
  // The moment goes into the address once the clock rests, never on every frame.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the resting moment is the trigger
  useEffect(() => {
    if (rested !== null) url.set({ t: iso(rested) }, true);
  }, [rested]);

  const seek = useCallback((at: number) => setT(at), []);
  // The pane's close hides it until a unit is picked again, on its lane, its dot or its track.
  const [shut, setShut] = useState(false);
  const focusedId = useRef(focused?.id);
  focusedId.current = focused?.id;
  const focusOn = useCallback(
    (id: string) => {
      setShut(false);
      if (id !== focusedId.current) url.set({ focus: id });
    },
    [url.set],
  );
  // The kept still or clip the gallery shows large; none is its newest.
  const [kept, setKept] = useState<{ unitId: string; id: string } | null>(null);
  const cards = useRef<HTMLDivElement>(null);
  const { lines, marks, dots, pointed, setHovered } = useMapLayers({
    shown,
    chosen,
    now,
    focusedId: focused?.id,
    colorOf,
    focusOn,
    seek,
  });

  function toggle() {
    if (!playing && now >= span.to) setT(span.from);
    setPlaying(!playing);
  }

  const online = Boolean(focused?.connected) && !(focused && loadedById[focused.id]?.offline);

  const box = useRef<HTMLDivElement>(null);
  const {
    photo,
    askPhoto,
    watch,
    setWatch,
    picking,
    setPicking,
    pickFootage,
    made,
    setMade,
    watchAt,
    channelOf,
  } = useLaneActs({ focusedId: focused?.id, span, view, setZoom, setPlaying, focusOn });
  const onWatch = (next: Watch | null) => {
    setWatch(next);
    setPlaying(false);
    // What loaded stays drawn after a stop, until the card plays from elsewhere.
    if (next && !sameCardWatch(next, watch)) setAhead(null);
  };
  // Inside what has loaded the picture jumps there; elsewhere the card plays again from that second,
  // or the picture, which the clock follows while it plays, would pull the clock straight back.
  const seekCard = (unit: Unit, at: number) => {
    if (ahead?.unitId === unit.id && at >= ahead.from && at <= ahead.to)
      return seekCards(cards.current, at);
    const next = watchAt(unit, secondOf(at));
    if (next) onWatch(next);
  };
  const pickedUnit = picking && chosen.find((u) => u.id === picking.unitId);
  useEffect(() => {
    setKept((now) => (now && now.unitId === focused?.id ? now : null));
  }, [focused?.id]);

  return (
    <div ref={box} className="absolute inset-0 flex flex-col">
      <div className="relative min-h-0 flex-1">
        <TrackMap
          points={NO_TRACK}
          lines={lines}
          dots={dots}
          marks={marks}
          cursor={pointed}
          zones={zones}
          onLineHover={setHovered}
          onLinePick={(at) => {
            focusOn(at.id);
            seek(at.at);
          }}
          className="absolute inset-0"
        />
        <div className="pointer-events-none absolute inset-0 z-10 flex items-start p-3">
          {focused && !shut ? (
            <DetailWindow storageKey="fs.playback.pane" width={PANE_W}>
              {(className) => (
                <FocusPane
                  me={me}
                  unit={focused}
                  period={period}
                  events={loadedById[focused.id]?.events ?? []}
                  view={view}
                  nav={nav}
                  t={now}
                  onSeek={seek}
                  channel={channelOf(focused)}
                  photo={photo?.unitId === focused.id ? photo : null}
                  made={made?.unitId === focused.id ? made.eventId : null}
                  watch={watch?.unitId === focused.id ? watch : null}
                  cards={cards}
                  kept={kept?.unitId === focused.id ? kept.id : null}
                  onKept={(id) => setKept(id === null ? null : { unitId: focused.id, id })}
                  onWatch={onWatch}
                  onClose={() => {
                    setShut(true);
                    setWatch(null);
                  }}
                  onCardTime={(played, loaded) => {
                    // The card's picture is the clock while it plays; paused, the clock rests.
                    setT(played);
                    if (watch) setAhead({ unitId: watch.unitId, from: watch.at, to: loaded });
                  }}
                  className={className}
                />
              )}
            </DetailWindow>
          ) : null}
        </div>
      </div>
      <LanesPanel
        box={box}
        view={view}
        nav={nav}
        now={now}
        trips={allTrips}
        playing={playing}
        canPlay={times.length >= 2}
        onToggle={toggle}
        onSeek={seek}
        onPick={(at) => {
          // The card being watched goes there too, as a click on its own lane takes it.
          const watched = watch && chosen.find((u) => u.id === watch.unitId);
          if (watched) seekCard(watched, at);
        }}
        tools={
          pickedUnit && picking ? (
            <FootageBar
              key={picking.unitId}
              unit={pickedUnit}
              at={picking.at}
              selection={picking.selection}
              online={pickedUnit.connected && !loadedById[pickedUnit.id]?.offline}
              onCancel={() => setPicking(null)}
              onMade={(eventId) => {
                setMade(eventId ? { unitId: pickedUnit.id, eventId } : null);
                setPicking(null);
              }}
            />
          ) : (
            <>
              <UnitsField
                units={units ?? []}
                value={{ unitIds, groupIds: [] }}
                onChange={(next) => url.set({ units: next.unitIds.join(',') || null }, true)}
              />
              <PeriodField
                value={period}
                presetKey={presetKey}
                presets={PICKS.map((p) => ({ ...p, period: resolve(p.key) }))}
                onChange={(_, next) => url.set({ from: next.from, to: next.to }, true)}
              />
              <UnitActs
                me={me}
                unit={focused}
                online={online}
                hasCamera={focused !== null && channelOf(focused) !== null}
                watching={watch !== null && watch.unitId === focused?.id}
                onPhoto={() => {
                  if (!focused) return;
                  focusOn(focused.id);
                  askPhoto(focused, secondOf(now));
                }}
                onWatch={() => {
                  if (!focused) return;
                  focusOn(focused.id);
                  const next = watchAt(focused, secondOf(now));
                  if (next) onWatch(next);
                }}
                onFootage={() => focused && pickFootage(focused, secondOf(now))}
              />
            </>
          )
        }
      >
        {chosen.map((unit, i) => (
          <UnitLane
            key={`${unit.id}|${spanKey}`}
            unit={unit}
            period={period}
            color={colorOf(i)}
            focused={unit.id === focused?.id}
            span={view}
            loaded={ahead?.unitId === unit.id ? ahead : null}
            onCardSeek={watch?.unitId === unit.id ? (at) => seekCard(unit, at) : undefined}
            onKept={(id, at) => {
              focusOn(unit.id);
              setKept({ unitId: unit.id, id });
              seek(at);
            }}
            t={now}
            onSeek={seek}
            onFocus={() => focusOn(unit.id)}
            onLoaded={onLoaded}
            picking={
              picking?.unitId === unit.id
                ? {
                    selection: picking.selection,
                    onSelection: (selection) => setPicking({ ...picking, selection }),
                  }
                : null
            }
          />
        ))}
      </LanesPanel>
    </div>
  );
}
