// Find a moment: a place, a radius and a rough time, then every unit the install says passed,
// and the clip around the moment it was closest, pulled from that camera's SD card.
import type { LngLat } from '@maplibre/maplibre-react-native';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Measurement, Pass, Unit } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { usableChannels } from '@/domain/channels';
import { around } from '@/domain/find';
import { placed } from '@/domain/meta';
import { dayChoices, dayStamp, hourOf, instantAt, shortDistance, speed, time } from '@/lib/format';
import { PlaceMap } from '@/map';
import { usePullClip } from '@/media';
import { GUTTER, SPACE } from '@/theme';
import {
  Busy,
  Button,
  Chips,
  Empty,
  Frame,
  Group,
  Inset,
  ListRow,
  Refusal,
  Segments,
  Txt,
  unitTitle,
} from '@/ui';

const RADII = ['100', '250', '500', '1000'];
const SPREADS = ['30', '60', '120'].map((min) => ({
  value: min,
  label: Number(min) < 60 ? `±${min} min` : `±${Number(min) / 60} h`,
}));
const DAY_COUNT = 7;
const HOURS = Array.from({ length: 24 }, (_, hour) => {
  const value = `${hour}`.padStart(2, '0');
  return { value, label: `${value}:00` };
});

const windowOf = (day: string, hour: string, spreadMin: string, zone?: string) => {
  const middle = instantAt(day, hour, zone);
  const spread = Number(spreadMin) * 60_000;
  return {
    from: new Date(middle - spread).toISOString(),
    to: new Date(middle + spread).toISOString(),
  };
};

function Passed({
  unit,
  pass,
  units,
  zone,
}: {
  unit: Unit;
  pass: Pass;
  units: Measurement;
  zone?: string;
}) {
  const clip = usePullClip();
  const { asked } = clip;
  const channels = usableChannels(unit).map((channel) => channel.n);
  const get = async () => {
    await clip.pull({
      vehicleId: unit.id,
      channels,
      ...around(pass.at, LIMITS.clipPadS),
    });
  };
  return (
    <ListRow
      title={unitTitle(unit)}
      subtitle={`${time(pass.at, zone)} · ${shortDistance(pass.metres, units)} · ${speed(pass.position.speed, units)}`}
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
  const { measurement, readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const fleet = useLoad('/v1/vehicles');
  const units = useMemo(
    () => (fleet.data?.vehicles ?? []).filter((unit) => !only || unit.id === only),
    [fleet.data, only],
  );
  const seats = useMemo<LngLat[]>(
    () => units.filter(placed).map((unit) => [unit.position.longitude, unit.position.latitude]),
    [units],
  );

  const [place, setPlace] = useState<LngLat | null>(null);
  const [radius, setRadius] = useState('250');
  const today = dayStamp(0, zone);
  const days = useMemo(() => dayChoices(DAY_COUNT, zone, today), [zone, today]);
  const [day, setDay] = useState<string | null>(today);
  const [hour, setHour] = useState<string | null>(hourOf(new Date(), zone));
  const [spread, setSpread] = useState('60');
  const [question, setQuestion] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    setDay(today);
    setHour(hourOf(new Date(), zone));
    setQuestion(null);
  }, [today, zone]);
  const search = useLoad('/v1/passes', { query: question ?? undefined, skip: question === null });
  const byId = useMemo(() => new Map(units.map((unit) => [unit.id, unit])), [units]);
  const passed = (search.data?.passes ?? []).flatMap((pass) => {
    const unit = byId.get(pass.vehicleId);
    return unit ? [{ unit, pass }] : [];
  });
  const radii = RADII.map((m) => ({ value: m, label: shortDistance(Number(m), measurement) }));

  const ready = place !== null && day !== null && hour !== null;
  const ask = () => {
    if (!place || !day || !hour) return;
    setQuestion({
      lat: String(place[1]),
      lon: String(place[0]),
      radiusM: radius,
      ...windowOf(day, hour, spread, zone),
      ...(only ? { units: only } : {}),
    });
  };

  if (fleet.loading) return <Busy label="Asking the install for the fleet…" />;

  return (
    <ScrollView
      contentContainerStyle={{ paddingBottom: SPACE.xxl, gap: SPACE.lg }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Frame height={260}>
        <PlaceMap place={place} radiusM={Number(radius)} onPlace={setPlace} seats={seats} />
      </Frame>
      <Txt face="footnote" tone="muted" align="center" style={{ paddingHorizontal: GUTTER }}>
        {place ? 'Tap elsewhere to move the place.' : 'Tap the map where it happened.'}
      </Txt>
      <Inset>
        <Segments choices={radii} chosen={radius} onChoose={setRadius} label="Radius" />
      </Inset>
      <Chips choices={days} chosen={day} onChoose={setDay} label="Day" />
      <Chips choices={HOURS} chosen={hour} onChoose={setHour} label="Around" />
      <Inset gap={SPACE.md}>
        <Segments choices={SPREADS} chosen={spread} onChoose={setSpread} label="Give or take" />
        <Button
          label="Find who passed"
          icon="magnifyingglass"
          disabled={!ready}
          busy={search.pending}
          onPress={ask}
        />
        <Refusal>{fleet.error ?? search.error}</Refusal>
      </Inset>
      {question ? (
        <Group title="Who passed">
          {search.pending || fleet.error || search.error ? null : passed.length === 0 ? (
            <Empty icon="mappin.slash">Nobody came inside the ring in that window.</Empty>
          ) : (
            passed.map(({ unit, pass }) => (
              <Passed key={unit.id} unit={unit} pass={pass} units={measurement} zone={zone} />
            ))
          )}
        </Group>
      ) : null}
    </ScrollView>
  );
}
