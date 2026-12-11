// A unit in the fleet grid: its first usable camera playing, or, when the grid has spent its
// live allowance or the camera is away, what the unit is doing instead.
import { View } from 'react-native';
import type { Unit } from '@/api/schema';
import { usableChannels } from '@/domain/channels';
import { UNIT_STATUS } from '@/domain/meta';
import { RADIUS, SPACE } from '@/theme';
import { Icon, Txt, unitNow } from '@/ui';
import { LiveView } from './live';

const SHADE = '#ffffffb3';

export function UnitTile({ unit, live }: { unit: Unit; live: boolean }) {
  const [first] = usableChannels(unit);
  const playing = live && unit.cameraOnline && first !== undefined;
  const meta = UNIT_STATUS[unit.status];
  return (
    <View style={{ gap: SPACE.sm }}>
      <LiveView
        stream={{ vehicleId: unit.id, channel: first?.n ?? 1 }}
        on={playing}
        style={{ aspectRatio: 16 / 10, borderRadius: RADIUS.md, borderCurve: 'continuous' }}
        idle={
          <View style={{ alignItems: 'center', gap: SPACE.xs }}>
            <Icon
              name={unit.cameraOnline ? meta.icon : 'video.slash.fill'}
              size={20}
              colour={SHADE}
            />
            <Txt face="caption" style={{ color: SHADE }}>
              {unit.cameraOnline ? meta.label : 'Camera offline'}
            </Txt>
          </View>
        }
      />
      <View>
        <Txt face="subhead" weight="600" numberOfLines={1}>
          {unit.name}
        </Txt>
        <Txt face="caption" tone="muted" numberOfLines={1}>
          {unitNow(unit, true)}
        </Txt>
      </View>
    </View>
  );
}
