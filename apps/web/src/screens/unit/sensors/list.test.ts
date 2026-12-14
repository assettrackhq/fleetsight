import type { SensorDef } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import { SENSOR_CONFIG } from '@/mock/sensors';
import { movedBefore } from './list';

const ids = (all: SensorDef[]) => all.map((s) => s.id);

describe('movedBefore', () => {
  it('puts the dragged sensor in the place of the one it is dropped on, system ones last', () => {
    const moved = movedBefore(SENSOR_CONFIG.sensors, 'odometer', 'ignition');
    expect(ids(moved)).toEqual([
      'odometer',
      'ignition',
      'signal',
      'speed',
      'satellites',
      'altitude',
      'heading',
    ]);
  });

  it('leaves the list as it is for a drop on itself', () => {
    expect(movedBefore(SENSOR_CONFIG.sensors, 'signal', 'signal')).toBe(SENSOR_CONFIG.sensors);
  });
});
