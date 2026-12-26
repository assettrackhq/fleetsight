// The navigation pane's last step: one module of the chosen unit at a time — sensors, trips, events, live, footage.
// Each module is its own component because each loads its own thing; the card is only the frame.

import type { Me, Media, Trip, Unit } from '@/api';
import { MediaModule } from '@/components/domain/modules/media.js';
import { Part } from '@/components/domain/modules/parts.js';
import { FootageModule, LiveModule, VideoModule } from '@/components/domain/modules/video.js';
import { Panel } from '@/components/ui/panel';
import type { When } from '@/domain/period';
import { m } from '@/paraglide/messages.js';
import { CommandsModule } from './commands.js';
import { EventsModule, EventsTable } from './events.js';
import { PositionModule } from './position.js';
import { MODULES, type ModuleKey } from './registry.js';
import { CountersModule, ProfileModule, SensorFacts, SensorsModule } from './sensors.js';
import { TripsModule, TripsTable } from './trips.js';

/** The full page each module opens in, filtered to this unit (and day, where one applies). */
function focusOf(unit: Unit, module: ModuleKey, when: When): string {
  const live = new URLSearchParams(window.location.search).get('ch');
  if (module === 'commands') return `/units/${unit.id}?tab=commands`;
  const extra = module === 'live' && live ? `&ch=${live}` : `&day=${when.ymd}`;
  return `/units/${unit.id}?tab=${module}${extra}`;
}

export function ModuleCard({
  unit,
  path,
  me,
  module,
  when,
  trip,
  onTrip,
  event,
  onEvent,
  sensor,
  onSensor,
  onCursor,
  media,
  onMedia,
  onClose,
  onBack,
  className,
}: {
  unit: Unit;
  /** The units list and the unit's card, as steps back from this pane. */
  path: { label: string; onSelect: () => void }[];
  me: Me;
  module: ModuleKey;
  /** The period the time-bound modules show, and changing it. */
  when: When;
  trip: Trip | null;
  onTrip: (trip: Trip | null) => void;
  /** The event open in the pane beside this one. */
  event: string | null;
  onEvent: (id: string) => void;
  /** The sensors charted in the pane beside this one; a click ticks one on or off. */
  sensor: string[];
  onSensor: (key: string) => void;
  /** A moment picked on the timeline, for a marker on the map. */
  onCursor: (point: { lat: number; lon: number } | null) => void;
  /** The clip or photo open in the pane beside this one, picked in the video library. */
  media?: string | null;
  onMedia: (media: Media | null) => void;
  /** Closes the unit, back to the list of units. */
  onClose: () => void;
  /** Back to the unit's card. */
  onBack: () => void;
  className?: string;
}) {
  const found = MODULES.find((mod) => mod.key === module);
  return (
    <Panel
      title={found?.label ?? m.monitoring_title_module()}
      path={path}
      onBack={onBack}
      titleTo={focusOf(unit, module, when)}
      expandable={false}
      scroll={module !== 'timeline' && module !== 'video'}
      className={className}
    >
      <ModuleBody
        unit={unit}
        me={me}
        module={module}
        when={when}
        trip={trip}
        onTrip={onTrip}
        event={event}
        onEvent={onEvent}
        sensor={sensor}
        onSensor={onSensor}
        onCursor={onCursor}
        media={media}
        onMedia={onMedia}
        onClose={onClose}
      />
    </Panel>
  );
}

type BodyProps = Omit<Parameters<typeof ModuleCard>[0], 'path' | 'onBack' | 'className'>;

/** What a module shows, without its pane. */
function ModuleBody({
  unit,
  me,
  module,
  when,
  trip,
  onTrip,
  event,
  onEvent,
  sensor,
  onSensor,
  onCursor,
  media,
  onMedia,
}: BodyProps) {
  return (
    <>
      {module === 'info' ? (
        <>
          <Part title={m.common_term_position()}>
            <PositionModule unit={unit} />
          </Part>
          {MODULES.map(({ key, info }) =>
            info ? (
              <Part key={key} title={info.title}>
                <info.Body unit={unit} />
              </Part>
            ) : null,
          )}
          <Part title={m.common_term_sensors()}>
            <SensorFacts unit={unit} />
          </Part>
          <Part title={m.monitoring_term_counters()}>
            <CountersModule unit={unit} />
          </Part>
          <Part title={m.common_term_profile()}>
            <ProfileModule unit={unit} />
          </Part>
        </>
      ) : null}
      {module === 'profile' ? <ProfileModule unit={unit} /> : null}
      {module === 'position' ? <PositionModule unit={unit} /> : null}
      {module === 'counters' ? <CountersModule unit={unit} /> : null}
      {module === 'media' ? (
        <MediaModule unit={unit} me={me} when={when} picked={media ?? null} onPick={onMedia} />
      ) : null}
      {module === 'sensors' ? (
        <SensorsModule unit={unit} picked={sensor} onSensor={onSensor} />
      ) : null}
      {module === 'video' ? (
        <VideoModule unit={unit} me={me} when={when} media={media} onMedia={onMedia} />
      ) : null}
      {module === 'timeline' ? (
        <TripsModule
          unit={unit}
          when={when}
          trip={trip}
          onTrip={onTrip}
          event={event}
          onEvent={onEvent}
          onCursor={onCursor}
        />
      ) : null}
      {module === 'trips' ? (
        when.above ? (
          <TripsTable unit={unit} when={when} trip={trip} onTrip={onTrip} />
        ) : (
          <TripsModule
            unit={unit}
            when={when}
            trip={trip}
            onTrip={onTrip}
            event={event}
            onEvent={onEvent}
            onCursor={onCursor}
          />
        )
      ) : null}
      {module === 'events' ? (
        when.above ? (
          <EventsTable unit={unit} when={when} picked={event} onEvent={onEvent} />
        ) : (
          <EventsModule unit={unit} when={when} picked={event} onEvent={onEvent} />
        )
      ) : null}
      {module === 'commands' ? <CommandsModule key={unit.id} unit={unit} me={me} /> : null}
      {module === 'live' ? <LiveModule unit={unit} me={me} /> : null}
      {module === 'footage' ? <FootageModule unit={unit} me={me} when={when} wide={false} /> : null}
    </>
  );
}

export { asModule, isVideo, MODULES, type ModuleKey } from './registry.js';
