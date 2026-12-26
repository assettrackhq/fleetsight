import type { Me, Media, SensorSeries, TrackPoint, Trip, Unit } from '@/api';
import type { EventClock } from '@/components/domain/event';
import type { Mark } from '@/components/domain/maps';
import { toggled, usePicked, withPick } from '@/components/domain/timeline';
import type { When } from '@/domain/period';
import { DetailWindow } from './DetailWindow';
import { type Dock, DockPane } from './dock';
import { EventPane } from './EventPane';
import { MediaPane } from './MediaPane';
import { ModuleCard } from './modules';
import { SensorPane } from './SensorPane';
import { TripPane } from './TripPane';
import { UnitCard } from './UnitCard';
import { CLOSE_MODULE, CLOSE_UNIT, type MonitoringUrl } from './url';

type Point = { lat: number; lon: number };

/** Two panes need about 60rem beside the map; below that the picked item takes the module's place. */
export const NARROW = '@min-[40rem]:@max-[60rem]:hidden';

/**
 * One pane navigates: the units list, a unit's card, then one of its modules, each step in the
 * place of the one before and its path a way back. What was picked in the module opens in a
 * window beside it, one at a time, and closing it leaves the first where it was.
 */
export function UnitPanels({
  dock,
  unit,
  unitsLabel,
  me,
  url,
  when,
  trip,
  onTripSaved,
  media,
  onMedia,
  onCursor,
  onSensorTrack,
  chips,
  onChips,
  track,
  clock,
  onSeries,
  onMarks,
}: {
  dock: Dock;
  unit: Unit;
  /** The units list's title, the first step of the path. */
  unitsLabel: string;
  me: Me;
  url: MonitoringUrl;
  when: When;
  trip: Trip | null;
  onTripSaved: () => void;
  media: Media | null;
  onMedia: (media: Media | null) => void;
  onCursor: (at: Point | null) => void;
  onSensorTrack: (track: TrackPoint[]) => void;
  /** The chips on this unit's card, edited on the card; each unit keeps its own. */
  chips: string[];
  onChips: (next: string[]) => void;
  /** The picked trip's track, drawn on the map. */
  track: TrackPoint[];
  /** The moment the trip or sensor pane shares with the map. */
  clock: EventClock;
  onSeries: (series: SensorSeries | null) => void;
  onMarks: (marks: Mark[]) => void;
}) {
  const { module, eventId, sensorKeys, set } = url;
  const [picked, setPicked] = usePicked();
  // The picks are the ones every chart reads; the address names them too, which opens the pane.
  // With the pane closed, a sensor already picked elsewhere opens it rather than coming off.
  const pickSensor = (key: string) => {
    // A full list gives up its oldest: that may be another unit's sensor, which nothing here shows.
    const off = sensorKeys.length > 0 && picked.some((p) => p.key === key);
    const next = off ? toggled(picked, key) : withPick(picked, key);
    setPicked(next);
    set({ sensor: next.map((p) => p.key).join(',') || null });
  };
  const showsMedia = (module === 'video' || module === 'media') && media !== null;
  const beside = Boolean(sensorKeys.length || trip || eventId || showsMedia);
  const toUnits = { label: unitsLabel, onSelect: () => set({ ...CLOSE_UNIT, video: null }) };
  const toCard = { label: unit.name, onSelect: () => set({ ...CLOSE_MODULE, video: null }) };

  return (
    <>
      <DockPane dock={dock} className={module && beside ? NARROW : undefined}>
        {(className) =>
          module ? (
            <ModuleCard
              unit={unit}
              path={[toUnits, toCard]}
              me={me}
              module={module}
              className={className}
              when={when}
              trip={trip}
              onTrip={(next) => {
                // A trip and an event are not open side by side: picking one closes the other.
                onCursor(null);
                set({ trip: next?.begin ?? null, event: next ? null : eventId });
              }}
              event={eventId}
              onEvent={(id) => set({ trip: null, event: id })}
              sensor={sensorKeys.length ? picked.map((p) => p.key) : []}
              onSensor={pickSensor}
              onCursor={onCursor}
              media={media?.id ?? null}
              onMedia={onMedia}
              onClose={toUnits.onSelect}
              onBack={toCard.onSelect}
            />
          ) : (
            <UnitCard
              unit={unit}
              me={me}
              path={[toUnits]}
              chips={chips}
              onChips={onChips}
              onModule={url.openModule}
              onBack={toUnits.onSelect}
              className={className}
            />
          )
        }
      </DockPane>
      {beside ? (
        <DetailWindow>
          {(className) =>
            eventId ? (
              <EventPane
                key={eventId}
                id={eventId}
                me={me}
                narrow
                onTrip={(ref) => {
                  onCursor(null);
                  set({ trip: ref.begin, event: null });
                }}
                onClose={() => {
                  onCursor(null);
                  set({ event: null, full: null });
                }}
                className={className}
              />
            ) : trip ? (
              <TripPane
                key={trip.id}
                unit={unit}
                me={me}
                trip={trip}
                onSaved={onTripSaved}
                onEvent={(id) => set({ trip: null, event: id })}
                onClose={() => set({ trip: null, full: null })}
                track={track}
                clock={clock}
                onSeries={onSeries}
                onMarks={onMarks}
                mapBehind
                className={className}
              />
            ) : showsMedia ? (
              <MediaPane
                key={media.id}
                unit={unit}
                me={me}
                media={media}
                onClose={() => onMedia(null)}
                className={className}
              />
            ) : (
              <SensorPane
                when={when}
                unit={unit}
                clock={clock}
                onTrack={onSensorTrack}
                onSeries={onSeries}
                onClose={() => set({ sensor: null, full: null })}
                className={className}
              />
            )
          }
        </DetailWindow>
      ) : null}
    </>
  );
}
