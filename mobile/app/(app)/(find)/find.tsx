// Find a moment: a place, a radius and a rough time, then every unit the install says passed,
// and the clip around the moment it was closest, pulled from that camera's SD card.
import type { LngLat } from '@maplibre/maplibre-react-native';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Pass, Unit } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { usableChannels } from '@/domain/channels';
import { around } from '@/domain/find';
import { placed } from '@/domain/meta';
import { dayLabel, dayStamp, kmh, time } from '@/lib/format';
import { PlaceMap } from '@/map';
import { usePullClip } from '@/media';
import { GUTTER, RADIUS, SPACE } from '@/theme';
import {
  Busy,
  Button,
  Chips,
  Empty,
  Group,
  ListRow,
  Refusal,
  Segments,
  Txt,
  unitTitle,
} from '@/ui';

const RADII = ['100', '250', '500', '1000'].map((m) => ({ value: m, label: `${m} m` }));
const SPREADS = ['30', '60', '120'].map((min) => ({
  value: min,
  label: Number(min) < 60 ? `±${min} min` : `±${Number(min) / 60} h`,
}));
const DAYS = Array.from({ length: 7 }, (_, back) => {
  const day = dayStamp(back);
  return { value: day, label: dayLabel(day) };
});
const HOURS = Array.from({ length: 24 }, (_, hour) => {
  const value = `${hour}`.padStart(2, '0');
  return { value, label: `${value}:00` };
});

const windowOf = (day: string, hour: string, spreadMin: string) => {
  const middle = new Date(`${day}T${hour}:30:00`).getTime();
  const spread = Number(spreadMin) * 60_000;
  return {
    from: new Date(middle - spread).toISOString(),
    to: new Date(middle + spread).toISOString(),
  };
};

function Passed({ unit, pass }: { unit: Unit; pass: Pass }) {
  const clip = usePullClip();
  const [asked, setAsked] = useState(false);
  const channels = usableChannels(unit).map((channel) => channel.n);
  const get = async () => {
    const request = await clip.pull({
      vehicleId: unit.id,
      channels,
      ...around(pass.at, LIMITS.clipPadS),
    });
    setAsked(request !== null);
  };
  return (
    <ListRow
      title={unitTitle(unit)}
      subtitle={`${time(pass.at)} · ${Math.round(pass.metres)} m · ${kmh(pass.speedKmh)}`}
      icon="car.fill"
      iconTone="info"
      chevron={false}
      trailing={
        <Button
          label={asked ? 'Asked' : 'Get clip'}
          icon={asked ? 'checkmark' : 'arrow.down.circle'}
          kind="tinted"
          busy={clip.busy}
          disabled={asked || channels.length === 0}
          onPress={() => void get()}
        />
      }
    />
  );
}

export default function Find() {
  const { unit: only } = useLocalSearchParams<{ unit?: string }>();
  const fleet = useLoad('/v1/vehicles');
  const units = useMemo(
    () => (fleet.data?.vehicles ?? []).filter((unit) => !only || unit.id === only),
    [fleet.data, only],
  );
  const seats = useMemo<LngLat[]>(
    () => units.filter(placed).map((unit) => [unit.lon, unit.lat]),
    [units],
  );

  const [place, setPlace] = useState<LngLat | null>(null);
  const [radius, setRadius] = useState('250');
  const [day, setDay] = useState<string | null>(DAYS[0]?.value ?? null);
  const [hour, setHour] = useState<string | null>(`${new Date().getHours()}`.padStart(2, '0'));
  const [spread, setSpread] = useState('60');
  const [question, setQuestion] = useState<Record<string, string> | null>(null);
  const search = useLoad('/v1/passes', { query: question ?? undefined, skip: question === null });
  const byId = useMemo(() => new Map(units.map((unit) => [unit.id, unit])), [units]);
  const passed = (search.data?.passes ?? []).flatMap((pass) => {
    const unit = byId.get(pass.vehicleId);
    return unit ? [{ unit, pass }] : [];
  });

  const ready = place !== null && day !== null && hour !== null;
  const ask = () => {
    if (!place || !day || !hour) return;
    setQuestion({
      lat: String(place[1]),
      lon: String(place[0]),
      radiusM: radius,
      ...windowOf(day, hour, spread),
      ...(only ? { units: only } : {}),
    });
  };

  if (fleet.loading) return <Busy label="Asking the install for the fleet…" />;

  return (
    <ScrollView
      contentContainerStyle={{ paddingBottom: SPACE.xxl, gap: SPACE.lg }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <View
        style={{
          height: 260,
          marginHorizontal: GUTTER,
          borderRadius: RADIUS.lg,
          borderCurve: 'continuous',
          overflow: 'hidden',
        }}
      >
        <PlaceMap place={place} radiusM={Number(radius)} onPlace={setPlace} seats={seats} />
      </View>
      <Txt face="footnote" tone="muted" align="center" style={{ paddingHorizontal: GUTTER }}>
        {place ? 'Tap elsewhere to move the place.' : 'Tap the map where it happened.'}
      </Txt>
      <View style={{ paddingHorizontal: GUTTER }}>
        <Segments choices={RADII} chosen={radius} onChoose={setRadius} label="Radius" />
      </View>
      <Chips choices={DAYS} chosen={day} onChoose={setDay} label="Day" />
      <Chips choices={HOURS} chosen={hour} onChoose={setHour} label="Around" />
      <View style={{ paddingHorizontal: GUTTER, gap: SPACE.md }}>
        <Segments choices={SPREADS} chosen={spread} onChoose={setSpread} label="Give or take" />
        <Button
          label="Find who passed"
          icon="magnifyingglass"
          disabled={!ready}
          busy={search.loading}
          onPress={ask}
        />
        {fleet.error || search.error ? <Refusal>{fleet.error ?? search.error}</Refusal> : null}
      </View>
      {question ? (
        <Group title="Who passed">
          {search.loading ? null : passed.length === 0 ? (
            <Empty icon="mappin.slash">Nobody came inside the ring in that window.</Empty>
          ) : (
            passed.map(({ unit, pass }) => <Passed key={unit.id} unit={unit} pass={pass} />)
          )}
        </Group>
      ) : null}
    </ScrollView>
  );
}
