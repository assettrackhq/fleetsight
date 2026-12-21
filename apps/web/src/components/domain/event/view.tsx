// An event read like a story of the library: its name and unit on one line, the facts as chips,
// then the sections the person chose, in their order: video, sensors and the thread. The pane
// beside the board and the full page are both this.

import { type ReactNode, useState } from 'react';
import { can } from '@/access';
import {
  api,
  type CardStatus,
  type EventDetails,
  type Me,
  type People,
  type TripRef,
  type Unit,
  type Units,
  useLoad,
  useSend,
} from '@/api';
import { ActivityLine } from '@/components/domain/ActivityLine';
import { CameraChip, WhenChips } from '@/components/domain/chips';
import { PaneTitle } from '@/components/domain/PaneTitle';
import {
  ArrowDownToLine,
  Camera,
  Check,
  ClipboardList,
  ClipStack,
  Gauge,
  MapPin,
  Radio,
  Route,
  Video,
} from '@/components/icons';
import { useGo } from '@/components/nav';
import { Dot } from '@/components/ui/badge';
import { Button, buttonStyles } from '@/components/ui/button';
import { ChipButton, InfoChip } from '@/components/ui/chip';
import { MoreMenu } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { channelName } from '@/domain/channels';
import { CARD_META, CARD_ORDER, eventName, levelMeta } from '@/domain/meta';
import { clock, coords, day, speed, spotOf } from '@/format';
import { m } from '@/paraglide/messages.js';
import { Assignee } from './assignee';
import { EventFootage } from './footage';
import { SectionLayout, type Shown } from './sections';
import { CardTabs, mark, rich } from './tabs';
import { endedAtOf, useEventClock } from './window';

export function EventTitle({ data }: { data: EventDetails }) {
  const { event } = data;
  return (
    <PaneTitle
      // The library's marks: a live recording is the radio, anything a camera reported the bell.
      icon={event.type === 'live_recording' ? Radio : ClipStack}
      name={<span className="truncate font-medium">{eventName(event.type)}</span>}
      unit={{
        name: data.vehicleName ?? event.ident,
        to: event.vehicleId ? `/units/${event.vehicleId}` : null,
        id: event.vehicleId,
      }}
    />
  );
}

/** Every camera's file as one zip, and the incident package: clips, track, thread and trail. */
export function EventActions({ data, me }: { data: EventDetails; me: Me }) {
  if (!can(me, 'media.download')) return null;
  // One zip: the report and every file the event still has.
  return (
    <a
      href={`/v1/events/${data.event.id}/package`}
      download
      aria-label={m.events_button_download_clip()}
      title={m.events_button_download_clip()}
      className={buttonStyles('outline', 'md')}
    >
      <ArrowDownToLine className="size-4" /> {m.events_button_download_clip()}
    </a>
  );
}

export function EventBody({
  data,
  me,
  reload,
  onTrip,
  mapBeside = false,
  sections,
}: {
  data: EventDetails;
  me: Me;
  reload: () => void;
  /** What shows under the chips, in order: the person's choice from `useEventSections`. */
  sections: Shown;
  /** A map next to this card already shows where it happened, so the card keeps none of its own. */
  mapBeside?: boolean;
  /** Opens the trip it happened in, in this card's place; without it, on the unit's timeline. */
  onTrip?: (trip: TripRef) => void;
}) {
  const navigate = useGo();
  const { data: units } = useLoad<Units>('/vehicles');
  const clock = useEventClock();
  const unit = units?.vehicles.find((u) => u.id === data.event.vehicleId) ?? null;
  const filmed = hasFootage(data.media);
  const [map, setMap] = useState(
    () => !data.media.some((media) => media.kind === 'clip' && media.status === 'ready'),
  );
  const { event } = data;
  const vehicleId = event.vehicleId;
  const toTrip =
    onTrip ??
    (vehicleId
      ? (t: TripRef) =>
          navigate(
            `/?unit=${vehicleId}&module=timeline&day=${day(new Date(t.begin))}&trip=${encodeURIComponent(t.begin)}`,
          )
      : undefined);
  return (
    <EventFootage
      data={data}
      unit={unit}
      me={me}
      rows={null}
      clock={clock}
      map={mapBeside ? undefined : { on: map, set: setMap }}
      show={mapBeside ? { map: false, sensors: true } : undefined}
      layout={(parts) => (
        <SectionLayout
          head={
            <Chips
              data={data}
              me={me}
              onChange={reload}
              onMap={mapBeside ? undefined : () => setMap(true)}
              onTrip={toTrip}
              names={cameras(data, unit)}
            />
          }
          sections={sections
            .filter((s) => s.on)
            .map(({ key }) => ({
              key,
              node:
                key === 'video' ? (
                  <>
                    {filmed ? null : (
                      <p className="mb-2 text-body text-muted-foreground">
                        {m.events_text_no_footage()}
                      </p>
                    )}
                    {parts.video}
                  </>
                ) : key === 'activity' ? (
                  <CardTabs
                    thread={data.thread}
                    origin={<Origin data={data} />}
                    me={me}
                    post={(body) => api.post(`/events/${event.id}/comments`, { body })}
                    onChange={reload}
                    looks={[event.id, ...data.media.map((f) => f.id)]}
                  />
                ) : (
                  parts[key]
                ),
            }))}
        />
      )}
    />
  );
}

/** A ready clip or photo, or a clip still arriving, is footage; a pending photo is not shown. */
export function hasFootage(media: Pick<EventDetails['media'][number], 'kind' | 'status'>[]) {
  return media.some(
    ({ kind, status }) =>
      (kind === 'clip' || kind === 'photo') &&
      (status === 'ready' || (kind === 'clip' && status === 'pending')),
  );
}

/** Who or what made the event: the person for a live recording or footage request, or the camera. */
export function originOf(
  event: { type: string; detail?: unknown },
  vehicleName: string | null,
): { kind: 'live' | 'requested' | 'reported'; name: string } {
  const by = ((event.detail ?? {}) as { by?: string | null }).by;
  const name = by || m.common_badge_someone();
  if (event.type === 'live_recording') return { kind: 'live', name };
  if (event.type === 'footage_request') return { kind: 'requested', name };
  return { kind: 'reported', name: vehicleName ?? m.events_text_the_camera() };
}

function Origin({ data }: { data: EventDetails }) {
  const { kind, name } = originOf(data.event, data.vehicleName);
  const icon = kind === 'live' ? Video : kind === 'requested' ? ClipboardList : Camera;
  const text = {
    live: m.events_text_activity_recorded,
    requested: m.events_text_activity_requested,
    reported: m.events_text_activity_reported,
  }[kind]({ name: mark(0) });
  return (
    <ActivityLine at={data.event.occurredAt} icon={icon}>
      {rich(text, [
        <b key="who" className="font-medium text-foreground">
          {name}
        </b>,
      ])}
    </ActivityLine>
  );
}

const cameras = (data: EventDetails, unit: Unit | null) =>
  [
    ...new Set(
      data.media
        .filter((media) => media.status !== 'gone')
        .map((media) => media.channel)
        .sort((a, b) => (a ?? 0) - (b ?? 0)),
    ),
  ].map((ch) => (ch ? channelName(unit, ch) : m.common_term_camera()));

/** State, who has it, when, how fast, where and with how many cameras. */
function Chips({
  data,
  me,
  onChange,
  onMap,
  onTrip,
  names,
}: {
  data: EventDetails;
  me: Me;
  onChange: () => void;
  onMap?: () => void;
  onTrip?: (trip: TripRef) => void;
  names: string[];
}) {
  const { event } = data;
  const { data: people, error: peopleError } = useLoad<People>('/users');
  const { send, busy, error } = useSend();
  const mayWrite = can(me, 'card.write');
  const state = CARD_META[event.reviewStatus];
  const ended = endedAtOf(event.detail);
  const spot = spotOf(event.position);
  const place = event.address ?? (spot ? coords(spot.lat, spot.lon) : null);
  const done = event.reviewStatus === 'done';
  async function move(status: CardStatus, back?: CardStatus) {
    await send(
      () => api.post(`/events/${event.id}/review`, { status }),
      back
        ? m.events_text_card_moved({ title: eventName(event.type), state: CARD_META[status].label })
        : undefined,
      back ? () => void move(back) : undefined,
    );
    onChange();
  }
  const trip = data.trip;
  const tripChip = trip ? (
    <>
      <Route /> {m.events_text_trip_span({ from: clock(trip.begin), to: clock(trip.end) })}
    </>
  ) : null;
  const stateChip = (
    <>
      <Dot tone={state.tone} /> {state.label}
    </>
  );
  return (
    <>
      <Problem error={error ?? peopleError} />
      {mayWrite ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={done ? 'outline' : 'primary'}
            disabled={busy}
            icon={done ? undefined : <Check className="size-4" />}
            onClick={() => void move(done ? 'in_review' : 'done', event.reviewStatus)}
          >
            {done ? m.events_button_reopen() : m.events_button_resolve()}
          </Button>
          <Assignee event={event} people={people} mayWrite onChanged={onChange} button />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1">
        {mayWrite ? (
          <MoreMenu
            label={m.common_term_state()}
            trigger={
              <ChipButton disabled={busy} title={m.common_term_state()}>
                {stateChip}
              </ChipButton>
            }
            items={CARD_ORDER.filter((s) => s !== event.reviewStatus).map((s) => ({
              label: CARD_META[s].label,
              icon: <Dot tone={CARD_META[s].tone} />,
              onSelect: () => void move(s, event.reviewStatus),
            }))}
          />
        ) : (
          <InfoChip title={m.common_term_state()}>{stateChip}</InfoChip>
        )}
        <Assignee event={event} people={people} mayWrite={mayWrite} onChanged={onChange} chip />
        <InfoChip title={m.events_term_level()}>
          <Dot tone={levelMeta(event.severity).tone} /> {levelMeta(event.severity).label}
        </InfoChip>
        <WhenChips from={event.occurredAt} to={ended} />
        {trip && onTrip ? (
          <ChipButton title={m.common_term_trip()} onClick={() => onTrip(trip)}>
            {tripChip}
          </ChipButton>
        ) : trip ? (
          <InfoChip title={m.common_term_trip()}>{tripChip}</InfoChip>
        ) : null}
        {event.position.speed !== null ? (
          <InfoChip title={m.common_term_speed()}>
            <Gauge /> {speed(event.position.speed)}
          </InfoChip>
        ) : null}
        {place ? (
          <PlaceChip title={place} onClick={onMap}>
            <MapPin /> <span className="truncate">{place}</span>
          </PlaceChip>
        ) : null}
        {names.length > 0 ? <CameraChip names={names} /> : null}
      </div>
    </>
  );
}

/** Shows the place on the card's own map; with none, it is only a label. */
function PlaceChip({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  return onClick ? (
    <ChipButton title={title} onClick={onClick} className="max-w-full min-w-0">
      {children}
    </ChipButton>
  ) : (
    <InfoChip title={title} className="max-w-full min-w-0">
      {children}
    </InfoChip>
  );
}
