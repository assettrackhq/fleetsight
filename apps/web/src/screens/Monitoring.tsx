// The screen the console opens on: the fleet on a map, with at most two panes floating over it.
// Map or table, the same filters and the same selection, all of it kept in the URL so a view is a link.

import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Me, Media, SensorSeries, TrackPoint, Units, Zones } from '@/api';
import { useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { useEventClock } from '@/components/domain/event';
import { FleetMap, type Mark } from '@/components/domain/maps';
import { useRecordings } from '@/components/domain/recording';
import { setPicked, toggled, usePicked, withPick } from '@/components/domain/timeline';
import { Beacon, History, MapIcon, Radio } from '@/components/icons';
import { PageHeader, Sheet } from '@/components/layout/Page';
import { Dot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/tabs';
import { CAMERAS, camerasToLook } from '@/domain/camera';
import { useDay } from '@/domain/period';
import { forgetReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';
import { type Asked, SavedCommand } from './monitoring/actions/SavedCommand';
import { useCardChips } from './monitoring/chips';
import { useCovered } from './monitoring/covered';
import { DockPane, useDock } from './monitoring/dock';
import { HotspotPane, useHotspots } from './monitoring/hotspots';
import { LiveView } from './monitoring/live';
import { useMoment } from './monitoring/moment';
import { NO_TRACK, useMapOverlay } from './monitoring/overlay';
import { UnitPanels } from './monitoring/Panels';
import { PlaybackView } from './monitoring/replay';
import { UnitList } from './monitoring/UnitList';
import { CLOSE_MODULE, useEscapeStack, useMonitoringUrl } from './monitoring/url';
import { StateMenu, unitsTitle } from './monitoring/Worklist';

const NO_MARKS: Mark[] = [];

export function Monitoring({ me }: { me: Me }) {
  const url = useMonitoringUrl();
  const { view, status, unitId, module, sensorKeys, set } = url;
  const recs = useRecordings();
  const [sensorTrack, setSensorTrack] = useState<TrackPoint[]>(NO_TRACK);
  const [cursor, setCursor] = useState<{ lat: number; lon: number } | null>(null);
  const clock = useEventClock();
  const [series, setSeries] = useState<SensorSeries | null>(null);
  const [marks, setMarks] = useState<Mark[]>(NO_MARKS);
  const [picked] = usePicked();
  const hotspots = useHotspots(set);

  const when = useDay();
  const [media, setMedia] = useState<Media | null>(null);

  const {
    data,
    error: unitsError,
    reload: reloadUnits,
  } = useLoad<Units>('/vehicles', POLL_MS.near, 'units');
  const zones = useLoad<Zones>('/zones').data?.zones;
  const units = data?.vehicles ?? null;

  const looking = useMemo(() => camerasToLook(units ?? []), [units]);
  const shown = useMemo(
    () =>
      status === CAMERAS
        ? looking
        : (units ?? []).filter((unit) => status === 'all' || unit.status === status),
    [status, looking, units],
  );
  const title = unitsTitle(status, looking.length);
  const [customizing, setCustomizing] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const stateMenu = (
    <StateMenu
      status={status}
      cameras={looking.length}
      onStatus={(value) => set({ status: value === 'all' ? null : value }, true)}
      onCustomize={view === 'map' ? () => setCustomizing(true) : undefined}
    />
  );
  const chosen = units?.find((unit) => unit.id === unitId) ?? null;
  const { trip, reloadTrip, points } = useMapOverlay(chosen, url, when);
  const [chips, setChips] = useCardChips(unitId);
  // A new ref per view lets the observer attach when the map pane comes back into the tree.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the view is what makes the ref new
  const row = useMemo<RefObject<HTMLDivElement | null>>(() => ({ current: null }), [view]);
  const dock = useDock(row);
  const covered = useCovered(row);
  const setUrl = useRef(url.set);
  setUrl.current = url.set;
  const select = useCallback((id: string) => setUrl.current({ unit: id, trip: null }), []);
  // The pressed sensor joins the picks every chart shares, and the address names them all, as the
  // unit's own list of sensors does.
  const openSensor = (id: string, key: string | null) => {
    const next = key ? withPick(picked, key) : [];
    if (key) setPicked(next);
    const sensor = next.map((p) => p.key).join(',') || null;
    set({ ...CLOSE_MODULE, unit: id, module: 'sensors', sensor });
  };
  const track = sensorKeys.length ? sensorTrack : points;
  const moment = useMoment(track, clock, series);

  const shownMarks = useMemo(() => [...marks, ...moment.stops], [marks, moment.stops]);

  // A different unit or module is a different question: the picked media and cursor go back, and
  // with another trip the shared moment too. Adjusted during the render and not in an effect, so
  // the panel never paints the old unit's media.
  const question = `${unitId}/${module}/`;
  const [last, setLast] = useState(`${question}${url.tripBegin}`);
  if (last !== `${question}${url.tripBegin}`) {
    if (!last.startsWith(question)) {
      setMedia(null);
      setCursor(null);
    }
    setLast(`${question}${url.tripBegin}`);
    clock.setNow(null);
    clock.setHover(null);
  }

  // A link names its sensors: they become the picked ones, as if picked here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, as the page opens
  useEffect(() => {
    if (sensorKeys.length === 0 || sensorKeys.join() === picked.map((p) => p.key).join()) return;
    const kept = picked.filter((p) => sensorKeys.includes(p.key));
    setPicked(
      sensorKeys.reduce(
        (list, key) => (list.some((p) => p.key === key) ? list : toggled(list, key)),
        kept,
      ),
    );
  }, []);

  // Back on the map: the way back has been used, so pages stop offering it.
  useEffect(forgetReturn, []);
  useEscapeStack(url, trip, media ? () => setMedia(null) : null);

  const recording = recs.some((r) => r.endedAt === null);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        icon={Beacon}
        title={m.common_term_monitoring()}
        tabs={
          <Segmented<'map' | 'live' | 'playback'>
            value={view}
            onChange={(next) =>
              set({
                view: next === 'map' ? null : next,
                // The unit picked on the map is the one played back, unless the link names others.
                ...(next === 'playback' && unitId && url.playback.unitIds.length === 0
                  ? { units: unitId, focus: unitId }
                  : {}),
              })
            }
            options={[
              { value: 'map', label: m.common_term_map(), icon: <MapIcon className="size-3.5" /> },
              {
                value: 'live',
                label: m.common_badge_live(),
                // Something is being recorded: the tab says so from anywhere on the page.
                icon: recording ? (
                  <Dot tone="danger" className="size-2 animate-pulse" />
                ) : (
                  <Radio className="size-3.5" />
                ),
              },
              {
                value: 'playback',
                label: m.monitoring_tab_playback(),
                icon: <History className="size-3.5" />,
              },
            ]}
          />
        }
      />
      {unitsError ? (
        <div className="flex items-center gap-2 border-b border-border px-4 py-2">
          <Problem error={unitsError} />
          <Button variant="outline" size="sm" onClick={reloadUnits}>
            {m.common_button_try_again()}
          </Button>
        </div>
      ) : null}
      <Sheet className="@container relative overflow-hidden">
        {view === 'playback' ? (
          <PlaybackView me={me} units={units} url={url} zones={zones} />
        ) : view === 'live' ? (
          <LiveView
            me={me}
            units={units ? shown : null}
            title={title}
            menu={stateMenu}
            zones={zones}
          />
        ) : (
          <>
            <FleetMap
              units={shown}
              selectedId={unitId}
              onSelect={select}
              track={track}
              cursor={moment.cursor ?? (sensorKeys.length || module === 'timeline' ? cursor : null)}
              marks={shownMarks}
              onTrackHover={clock.setHover}
              onTrackPick={clock.seek}
              covered={covered}
              zones={zones}
              hotspots={hotspots}
              className="absolute inset-0"
            />
            {/* The panels float: the map keeps every pixel they are not covering. */}
            <div
              ref={row}
              className="pointer-events-none absolute inset-0 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto scroll-px-3 p-3 sm:snap-none"
            >
              <DockPane dock={dock} hidden={Boolean(chosen)}>
                {(className) => (
                  <UnitList
                    me={me}
                    editing={customizing && !chosen}
                    onEditing={setCustomizing}
                    onSensor={openSensor}
                    onCommand={setAsked}
                    away={Boolean(chosen)}
                    className={className}
                    title={title}
                    menu={stateMenu}
                    health={status === CAMERAS}
                    units={units ? shown : null}
                    error={unitsError}
                    onRetry={reloadUnits}
                    chosen={unitId}
                    onPick={select}
                  />
                )}
              </DockPane>
              {hotspots.on && !chosen ? <HotspotPane hotspots={hotspots} /> : null}
              {chosen ? (
                <UnitPanels
                  dock={dock}
                  unit={chosen}
                  unitsLabel={title}
                  me={me}
                  url={url}
                  when={when}
                  trip={trip}
                  onTripSaved={reloadTrip}
                  media={media}
                  onMedia={setMedia}
                  onCursor={setCursor}
                  onSensorTrack={setSensorTrack}
                  chips={chips}
                  onChips={setChips}
                  track={points}
                  clock={clock}
                  onSeries={setSeries}
                  onMarks={setMarks}
                />
              ) : null}
            </div>
          </>
        )}
      </Sheet>
      {asked ? (
        <SavedCommand
          // The unit as it is now: it may have gone offline since the menu was opened.
          asked={{ ...asked, unit: units?.find((one) => one.id === asked.unit.id) ?? asked.unit }}
          onClose={() => setAsked(null)}
        />
      ) : null}
    </div>
  );
}
