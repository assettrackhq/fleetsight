// One unit: where it is now, what its camera is doing, and the numbers a reviewer asks for
// before deciding whether to look at the day.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import { cameraTone, SD_STATUS, UNIT_STATUS } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { bytes, duration, km, kmh, since } from '@/lib/format';
import { FleetMap } from '@/map';
import { GUTTER, SPACE } from '@/theme';
import { Busy, Group, ListRow, Pill, Refusal, Row, Txt } from '@/ui';

export default function UnitScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: unit, error, loading } = usePoll('/v1/vehicles/{id}', { params: { id } });

  if (loading) return <Busy label="Asking the install for this unit…" />;
  if (!unit) return <Refusal>{error ?? 'This unit is not on the install.'}</Refusal>;

  const status = UNIT_STATUS[unit.status];
  const sd = SD_STATUS[unit.cameraSd];

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: unit.name }} />
      {/* The map is the top of the screen, not a card in it: a fix is where the unit is, and a
          border around it would read as one picture among several. */}
      <View style={{ height: 240 }}>
        <FleetMap units={[unit]} selectedId={unit.id} fitLabel="Centre the vehicle" />
      </View>
      <ScrollView
        contentContainerStyle={{ paddingVertical: GUTTER, gap: SPACE.xl }}
        contentInsetAdjustmentBehavior="automatic"
      >
        {error ? (
          <View style={{ paddingHorizontal: GUTTER }}>
            <Refusal>{error}</Refusal>
          </View>
        ) : null}
        <View style={{ paddingHorizontal: GUTTER, gap: SPACE.xs }}>
          <Row between top>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt face="title2" numberOfLines={1} heading>
                {unit.name}
              </Txt>
              <Txt face="subhead" tone="muted">
                {[unit.plate, unit.model, unit.ident].filter(Boolean).join(' · ')}
              </Txt>
            </View>
            <Pill label={status.label} tone={status.tone} icon={status.icon} />
          </Row>
          <Txt face="footnote" tone="muted">
            {unit.address ?? 'No address for the last fix.'}
          </Txt>
        </View>
        <Group title="Driving">
          <ListRow title="For" value={duration(unit.stateMs)} chevron={false} />
          <ListRow title="Speed" value={kmh(unit.speedKmh)} chevron={false} />
          <ListRow title="Today" value={km(unit.distanceTodayKm)} chevron={false} />
          <ListRow title="Odometer" value={km(unit.odometerKm)} chevron={false} />
          <ListRow
            title="Engine hours"
            value={`${unit.engineHours.toFixed(1)} h`}
            chevron={false}
          />
          <ListRow title="Last seen" value={since(unit.lastSeenAt)} chevron={false} />
        </Group>
        <Group title="Camera">
          <ListRow
            title={unit.cameraOnline ? 'Online' : 'Offline'}
            icon={unit.cameraOnline ? 'video.fill' : 'video.slash.fill'}
            iconTone={cameraTone(unit.cameraOnline)}
            trailing={<Pill label={sd.label} tone={sd.tone} icon={sd.icon} />}
            chevron={false}
          />
          <ListRow title="Channels" value={`${unit.cameraChannels}`} chevron={false} />
          <ListRow
            title="Lens"
            value={unit.cameraObstructed ? 'Obstructed' : 'Clear'}
            chevron={false}
          />
          <ListRow title="Last clip" value={since(unit.cameraLastClipAt)} chevron={false} />
          <ListRow title="This month" value={bytes(unit.dataMonthBytes)} chevron={false} />
        </Group>
        <Group>
          <ListRow
            title="The day it has driven"
            subtitle="Trips, idling and the line on a map"
            onPress={() => {
              feel.select();
              router.push({ pathname: '/unit/[id]/track', params: { id: unit.id } });
            }}
          />
        </Group>
      </ScrollView>
    </View>
  );
}
