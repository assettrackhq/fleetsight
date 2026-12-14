// The one place a sensor's defaults live: drafts, seeds and tests all start from here.
import { type SensorDef, TYPE_ICON } from '@fleetsight-core/contract';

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
    digital: null,
    intervals: [],
    shown: true,
    unavailable: null,
    channel: null,
    ...d,
  };
}
