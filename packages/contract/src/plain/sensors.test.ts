import { describe, expect, it } from 'vitest';
import { signalSensorOf } from './sensors.js';

describe('signalSensorOf', () => {
  it('finds the seeded sensor, a template entry and a sensor named Signal', () => {
    expect(signalSensorOf([{ id: 'signal', name: 'Signal' }])?.id).toBe('signal');
    expect(signalSensorOf([{ id: 't.signal.1', name: 'RSSI' }])?.id).toBe('t.signal.1');
    expect(signalSensorOf([{ id: 'e1', name: ' signal ' }])?.id).toBe('e1');
    expect(signalSensorOf([{ id: 'key', name: 'Ignition' }])).toBeUndefined();
  });
});
