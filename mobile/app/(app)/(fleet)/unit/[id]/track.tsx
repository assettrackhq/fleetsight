// A day of one unit, and the trips it is made of. Picking a trip narrows the line to it; the
// line is asked for by window, so the whole day is the window with no trip picked.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Measurement, Trip } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { placed } from '@/domain/meta';
import { dayChoices, dayStamp, dayWindow, distance, duration, speed, time } from '@/lib/format';
import { TrackMap } from '@/map';
import { dayParam } from '@/navigation/params';
import { GUTTER, SPACE } from '@/theme';
import { Busy, Chips, Empty, Group, ListRow, Refusal, TownsCredit, Txt } from '@/ui';

/**
 * The day as the window the track route takes, in the reader's zone. The route's `to` is
 * inclusive, so the window ends a millisecond before the next midnight, whatever the day's length.
 */
const windowOf = (day: string, trip: Trip | null, zone?: string): { from: string; to: string } => {
  if (trip) return { from: trip.begin, to: trip.end };
  return dayWindow(day, zone);
};

const TripRow = memo(function TripRow({
  trip,
  units,
  zone,
  chosen,
  onSelect,
}: {
  trip: Trip;
  units: Measurement;
  zone?: string;
  chosen: boolean;
  onSelect: (id: string) => void;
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
      selected={chosen}
      chevron={false}
      onPress={() => onSelect(trip.id)}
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
  const choices = useMemo(() => dayChoices(LIMITS.historyDays, zone, today), [zone, today]);
  const selected = dayParam(
    linkedDay,
    choices.map((choice) => choice.value),
    today,
  );
  const [day, setDay] = useState(selected);
  const [tripId, setTripId] = useState<string | null>(null);
  // A cold link restores its local-day window; an omitted or unknown day keeps today's default.
  useEffect(() => {
    setDay(selected);
    if (linkedDay !== selected) router.setParams({ day: selected });
    setTripId(null);
  }, [selected, linkedDay]);
  const toggle = useCallback(
    (picked: string) => setTripId((held) => (held === picked ? null : picked)),
    [],
  );

  const trips = useLoad('/v1/vehicles/{id}/trips', { params: { id }, query: { day } });
  const chosen = trips.data?.trips.find((trip) => trip.id === tripId) ?? null;
  const span = useMemo(() => windowOf(day, chosen, zone), [day, chosen, zone]);
  const track = useLoad('/v1/vehicles/{id}/track', { params: { id }, query: span });
  const unit = useLoad('/v1/vehicles/{id}', { params: { id } });
  // A day with no driving still has a place: where the unit stands, not the map's opening view.
  const here =
    unit.data && placed(unit.data)
      ? { lat: unit.data.position.latitude, lon: unit.data.position.longitude }
      : null;

  const list = trips.data?.trips ?? [];
  const driven = list.reduce((sum, trip) => sum + trip.distanceKm, 0);
  const idle = list.reduce((sum, trip) => sum + trip.idleMs, 0);

  return (
    <View style={{ flex: 1 }}>
      {/* The chips name the day; a title would repeat them over the map's street names. */}
      <Stack.Screen options={{ title: 'Route', headerTitle: '' }} />
      <View style={{ height: 280 }}>
        <TrackMap points={track.data?.points ?? []} pin={list.length ? null : here} />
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
            setTripId(null);
          }}
        />
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: GUTTER, gap: SPACE.md }}
        contentInsetAdjustmentBehavior="automatic"
      >
        <Refusal inset>{trips.error ?? track.error}</Refusal>
        {trips.pending ? (
          <Busy label="Asking the install for the day…" />
        ) : list.length === 0 ? (
          <Empty icon="map">It did not move on this day.</Empty>
        ) : (
          <>
            <Group
              title={`${list.length} ${list.length === 1 ? 'trip' : 'trips'}`}
              note={
                tripId ? 'Tapping the trip again puts the whole day back on the map.' : undefined
              }
            >
              {list.map((trip) => (
                <TripRow
                  key={trip.id}
                  trip={trip}
                  units={units}
                  zone={zone}
                  chosen={trip.id === tripId}
                  onSelect={toggle}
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
