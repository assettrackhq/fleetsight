// One unit: its camera on top when it is online, the three things asked of a unit most (live, the
// day's route, a moment near it), then the numbers a reviewer reads before deciding.
import { type Href, Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import { usableChannels } from '@/domain/channels';
import { cameraTone, SD_STATUS, UNIT_STATUS } from '@/domain/meta';
import { go } from '@/flows/go';
import { bytes, duration, km, kmh, since } from '@/lib/format';
import { FleetMap } from '@/map';
import { LiveView } from '@/media';
import { GUTTER, SPACE } from '@/theme';
import type { SFSymbol } from '@/ui';
import { Busy, Button, Group, Icon, ListRow, Pill, Refusal, Row, Tap, Txt } from '@/ui';

export default function UnitScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: unit, error, loading } = usePoll('/v1/vehicles/{id}', { params: { id } });

  if (loading) return <Busy label="Asking the install for this unit…" />;
  if (!unit) return <Refusal>{error ?? 'This unit is not on the install.'}</Refusal>;

  const status = UNIT_STATUS[unit.status];
  const sd = SD_STATUS[unit.cameraSd];
  const [first] = usableChannels(unit);
  const live = unit.cameraOnline && first !== undefined;
  const actions: { label: string; icon: SFSymbol; href: Href; off?: boolean }[] = [
    {
      label: 'Live',
      icon: 'video.fill',
      href: { pathname: '/unit/[id]/live', params: { id } },
      off: !live,
    },
    {
      label: 'Route',
      icon: 'point.topleft.down.to.point.bottomright.curvepath',
      href: { pathname: '/unit/[id]/track', params: { id } },
    },
    { label: 'Find', icon: 'scope', href: { pathname: '/find', params: { unit: id } } },
  ];

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          // The name heads the page under the picture; over the map it would sit on the street
          // names. `title` still names the back button of the screens this one opens.
          title: unit.name,
          headerTitle: '',
          headerRight: () => (
            <Tap onPress={go({ pathname: '/unit/[id]/settings', params: { id } })} label="Settings">
              <Icon name="gearshape" size={20} tone="accent" />
            </Tap>
          ),
        }}
      />
      {/* The picture is the top of the screen, not a card in it: live where the camera can give it,
          otherwise where the unit is. */}
      <View style={{ height: 230 }}>
        {live ? (
          <LiveView stream={{ vehicleId: unit.id, channel: first.n }} style={{ flex: 1 }} />
        ) : (
          <FleetMap units={[unit]} selectedId={unit.id} fitLabel="Centre the vehicle" />
        )}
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
        <Row gap={SPACE.sm} style={{ paddingHorizontal: GUTTER }}>
          {actions.map((action) => (
            <Button
              key={action.label}
              label={action.label}
              icon={action.icon}
              kind="tinted"
              disabled={action.off}
              onPress={go(action.href)}
              style={{ flex: 1 }}
            />
          ))}
        </Row>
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
      </ScrollView>
    </View>
  );
}
