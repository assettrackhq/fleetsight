import { describe, expect, it } from 'vitest';
import { signalSensorOf } from './sensors.js';

describe('signalSensorOf', () => {
  it('finds the seeded sensor, a template entry and a sensor named Signal', () => {
    const custom = { type: 'custom' };
    expect(signalSensorOf([{ id: 'signal', name: 'Signal', ...custom }])?.id).toBe('signal');
    expect(signalSensorOf([{ id: 't.signal.1', name: 'RSSI', ...custom }])?.id).toBe('t.signal.1');
    expect(signalSensorOf([{ id: 'e1', name: ' signal ', ...custom }])?.id).toBe('e1');
    expect(signalSensorOf([{ id: 'key', name: 'Ignition', type: 'ignition' }])).toBeUndefined();
  });

  it('ignores digital sensors that share the id or name', () => {
    expect(signalSensorOf([{ id: 'e1', name: 'Signal', type: 'customDigital' }])).toBeUndefined();
    expect(
      signalSensorOf([{ id: 'signal', name: 'Turn signal', type: 'customDigital' }]),
    ).toBeUndefined();
  });
});
