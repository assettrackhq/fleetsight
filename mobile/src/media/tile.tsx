// A unit in the fleet grid: its first usable camera playing, or, when the grid has spent its
// live allowance or the camera is away, what the unit is doing instead.
import { View } from 'react-native';
import type { Measurement, Unit } from '@/api/schema';
import { usableChannels } from '@/domain/channels';
import { UNIT_STATUS } from '@/domain/meta';
import { FIXED, RADIUS, SPACE } from '@/theme';
import { Icon, Txt, unitNow } from '@/ui';
import { LiveView } from './live';

export function UnitTile({ unit, units, live }: { unit: Unit; units: Measurement; live: boolean }) {
  const [first] = usableChannels(unit);
  const playing = live && unit.connected && first !== undefined;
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
              name={unit.connected ? meta.icon : 'video.slash.fill'}
              size={20}
              colour={FIXED.inkDim}
            />
            <Txt face="caption" style={{ color: FIXED.inkDim }}>
              {unit.connected ? meta.label : 'Camera offline'}
            </Txt>
          </View>
        }
      />
      <View>
        <Txt face="subhead" weight="600" numberOfLines={1}>
          {unit.name}
        </Txt>
        <Txt face="caption" tone="muted" numberOfLines={1}>
          {unitNow(unit, units, true)}
        </Txt>
      </View>
    </View>
  );
}
