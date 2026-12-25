// A local day of one unit. Each trip opens its own begin-addressed detail; the map holds the
// whole day's exact returned positions until replay owns a moving cursor.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { memo, useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Measurement, Trip } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { placed } from '@/domain/meta';
import {
  dayChoices,
  dayLabel,
  dayStamp,
  dayWindow,
  distance,
  duration,
  speed,
  time,
} from '@/lib/format';
import { TrackMap } from '@/map';
import { dayParam } from '@/navigation/params';
import { goTrip } from '@/navigation/routes';
import { GUTTER, SPACE } from '@/theme';
import { Busy, Chips, Empty, Group, ListRow, Refusal, TownsCredit, Txt } from '@/ui';

/**
 * The day as the inclusive track window in the reader's zone, whatever the day's DST length.
 */
const windowOf = (day: string, zone?: string): { from: string; to: string } => dayWindow(day, zone);

const TripRow = memo(function TripRow({
  trip,
  units,
  zone,
  onOpen,
}: {
  trip: Trip;
  units: Measurement;
  zone?: string;
  onOpen: (begin: string) => void;
}) {
  return (
    <ListRow
      title={`${time(trip.begin, zone)} – ${time(trip.end, zone)}`}
      subtitle={[
        trip.driver?.name,
        `${trip.startAddress ?? 'Somewhere'} → ${trip.endAddress ?? 'somewhere'}`,
      ]
        .filter(Boolean)
        .join(' · ')}
      trailing={
        <View style={{ alignItems: 'flex-end' }}>
          <Txt face="subhead" tabular>
            {distance(trip.distanceKm, units)}
          </Txt>
          <Txt face="caption" tone="muted" tabular>
            {speed(trip.maxSpeedKmh, units)} max
          </Txt>
        </View>
      }
      onPress={() => onOpen(trip.begin)}
    />
  );
});

export default function Track() {
  const { id, day: linkedDay } = useLocalSearchParams<{ id: string; day?: string | string[] }>();
  const { measurement: units, readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const today = dayStamp(0, zone);
  // Built from today, not from whenever the module loaded: a phone left open overnight would
  // otherwise go on offering yesterday as 'Today'.
  const recent = useMemo(() => dayChoices(LIMITS.historyDays, zone, today), [zone, today]);
  const selected = dayParam(
    linkedDay,
    recent.map((choice) => choice.value),
    today,
  );
  // An event link can name an older day than the recent picker; make that exact selection visible.
  const choices =
    selected === today || recent.some((choice) => choice.value === selected)
      ? recent
      : [...recent, { value: selected, label: dayLabel(selected, zone) }];
  const [day, setDay] = useState(selected);
  // A cold link restores its local-day window; an omitted or unknown day keeps today's default.
  useEffect(() => {
    setDay(selected);
    if (linkedDay !== selected) router.setParams({ day: selected });
  }, [selected, linkedDay]);

  const trips = useLoad('/v1/vehicles/{id}/trips', {
    params: { id },
    query: { day },
    resetOnKeyChange: true,
  });
  const span = useMemo(() => windowOf(day, zone), [day, zone]);
  const track = useLoad('/v1/vehicles/{id}/track', {
    params: { id },
    query: span,
    resetOnKeyChange: true,
  });
  const unit = useLoad('/v1/vehicles/{id}', { params: { id } });
  // A day with no driving still has a place: where the unit stands, not the map's opening view.
  const here =
    unit.data && placed(unit.data)
      ? { lat: unit.data.position.latitude, lon: unit.data.position.longitude }
      : null;

  const list = trips.pending ? [] : (trips.data?.trips ?? []);
  const driven = list.reduce((sum, trip) => sum + trip.distanceKm, 0);
  const idle = list.reduce((sum, trip) => sum + trip.idleMs, 0);

  return (
    <View style={{ flex: 1 }}>
      {/* The chips name the day; a title would repeat them over the map's street names. */}
      <Stack.Screen options={{ title: 'Route', headerTitle: '' }} />
      <View style={{ height: 280 }}>
        <TrackMap
          points={track.pending ? [] : (track.data?.points ?? [])}
          pin={list.length ? null : here}
        />
      </View>
      <View style={{ paddingVertical: SPACE.md }}>
        <Chips
          choices={choices}
          chosen={day}
          label="Day"
          onChoose={(picked) => {
            const next = picked ?? today;
            setDay(next);
            router.setParams({ day: next });
          }}
        />
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: GUTTER, gap: SPACE.md }}
        contentInsetAdjustmentBehavior="automatic"
      >
        <Refusal inset>{trips.error}</Refusal>
        <Refusal inset>{track.error}</Refusal>
        {trips.pending ? (
          <Busy label="Asking the install for the day…" />
        ) : !trips.data && trips.error ? (
          <Empty icon="map">This day could not be read. Reconnect and try again.</Empty>
        ) : list.length === 0 ? (
          <Empty icon="map">It did not move on this day.</Empty>
        ) : (
          <>
            <Group title={`${list.length} ${list.length === 1 ? 'trip' : 'trips'}`}>
              {list.map((trip) => (
                <TripRow
                  key={trip.begin}
                  trip={trip}
                  units={units}
                  zone={zone}
                  onOpen={(begin) => router.push(goTrip(id, day, begin))}
                />
              ))}
            </Group>
            <Txt face="footnote" tone="muted" align="center" tabular>
              {distance(driven, units)} · {duration(idle)} idling
            </Txt>
            <TownsCredit />
          </>
        )}
      </ScrollView>
    </View>
  );
}
