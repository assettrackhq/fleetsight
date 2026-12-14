// The one place a sensor's defaults live: drafts, seeds and tests all start from here.
import {
  DIGITAL_TYPES,
  type SensorDef,
  type SensorType,
  TYPE_ICON,
} from '@fleetsight-core/contract';

/// What an on/off sensor reads until a person names its words: never the bare 1 or 0.
export const ON_OFF: NonNullable<SensorDef['digital']> = {
  on: { word: 'On', tone: 'neutral' },
  off: { word: 'Off', tone: 'neutral' },
};

export function withDefaults(
  d: Pick<SensorDef, 'id' | 'name' | 'type' | 'formula'> & Partial<SensorDef>,
): SensorDef {
  return {
    unit: '',
    calibration: [],
    min: null,
    max: null,
    validator: null,
    icon: d.type === 'system' ? 'dot' : TYPE_ICON[d.type],
    digital: DIGITAL_TYPES.includes(d.type as SensorType) ? ON_OFF : null,
    intervals: [],
    shown: true,
    unavailable: null,
    channel: null,
    template: null,
    ...d,
  };
}
