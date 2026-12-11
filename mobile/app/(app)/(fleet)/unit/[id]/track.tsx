// A day of one unit, and the trips it is made of. Picking a trip narrows the line to it; the
// line is asked for by window, so the whole day is the window with no trip picked.
import { Stack, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Trip } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { dayLabel, dayStamp, duration, km, kmh, time } from '@/lib/format';
import { TrackMap } from '@/map';
import { GUTTER, SPACE } from '@/theme';
import { Busy, Chips, Empty, Group, ListRow, Refusal, Txt } from '@/ui';

// Built from today, not from whenever the module loaded: a phone left open overnight would
// otherwise go on offering yesterday as 'Today'.
const choicesFrom = (today: string) =>
  Array.from({ length: LIMITS.historyDays }, (_, back) => dayStamp(back)).map((day) => ({
    value: day,
    label: dayLabel(day, today),
  }));

/** The day as the window the track route takes, in the phone's own zone. */
const windowOf = (day: string, trip: Trip | null): { from: string; to: string } =>
  trip
    ? { from: trip.begin, to: trip.end }
    : {
        from: new Date(`${day}T00:00:00`).toISOString(),
        to: new Date(`${day}T23:59:59`).toISOString(),
      };

const TripRow = memo(function TripRow({
  trip,
  chosen,
  onSelect,
}: {
  trip: Trip;
  chosen: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <ListRow
      title={`${time(trip.begin)} – ${time(trip.end)}`}
      subtitle={`${trip.startAddress ?? 'Somewhere'} → ${trip.endAddress ?? 'somewhere'}`}
      trailing={
        <View style={{ alignItems: 'flex-end' }}>
          <Txt face="subhead" tabular>
            {km(trip.distanceKm)}
          </Txt>
          <Txt face="caption" tone="muted" tabular>
            {kmh(trip.maxSpeedKmh)} max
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
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = dayStamp(0);
  const [day, setDay] = useState(today);
  const [tripId, setTripId] = useState<string | null>(null);
  const choices = useMemo(() => choicesFrom(today), [today]);
  const toggle = useCallback(
    (picked: string) => setTripId((held) => (held === picked ? null : picked)),
    [],
  );

  const trips = useLoad('/v1/vehicles/{id}/trips', { params: { id }, query: { day } });
  const chosen = trips.data?.trips.find((trip) => trip.id === tripId) ?? null;
  const span = useMemo(() => windowOf(day, chosen), [day, chosen]);
  const track = useLoad('/v1/vehicles/{id}/track', { params: { id }, query: span });
  const unit = useLoad('/v1/vehicles/{id}', { params: { id } });
  // A day with no driving still has a place: where the unit stands, not the map's opening view.
  const here =
    unit.data && Number.isFinite(unit.data.lat) && Number.isFinite(unit.data.lon)
      ? { lat: unit.data.lat, lon: unit.data.lon }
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
            setDay(picked ?? today);
            setTripId(null);
          }}
        />
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: GUTTER, gap: SPACE.md }}
        contentInsetAdjustmentBehavior="automatic"
      >
        {trips.error ? (
          <View style={{ paddingHorizontal: GUTTER }}>
            <Refusal>{trips.error}</Refusal>
          </View>
        ) : null}
        {track.error ? (
          <View style={{ paddingHorizontal: GUTTER }}>
            <Refusal>{track.error}</Refusal>
          </View>
        ) : null}
        {trips.loading ? (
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
                <TripRow key={trip.id} trip={trip} chosen={trip.id === tripId} onSelect={toggle} />
              ))}
            </Group>
            <Txt face="footnote" tone="muted" align="center" tabular>
              {km(driven)} · {duration(idle)} idling
            </Txt>
          </>
        )}
      </ScrollView>
    </View>
  );
}
