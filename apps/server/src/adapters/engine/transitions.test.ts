// The engine's transitions: a message carries its position keys even when it has none, and the
// sweeper carries neither. The alert fix tells a silence the sweeper closed by those keys.
import { IntervalEngine, IntervalSweeper, type NormalizedMessage } from 'fleet-telematics-engine';
import { afterEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { vehicle } = await import('../../db/schema.js');
const { saveAlert } = await import('../../domain/alerts/index.js');
const { jobContext } = await import('./index.js');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const at = (second: number) => new Date(START + second * 1_000);
const message = (second: number, speed: number): NormalizedMessage => ({
  deviceId: 'shape',
  ident: 'shape',
  timestamp: at(second),
  serverTimestamp: at(second),
  lat: null,
  lon: null,
  altitude: 0,
  speed,
  course: 0,
  satellites: null,
  hdop: null,
  positionValid: false,
  ignition: false,
  movement: null,
  gsmSignal: null,
  batteryVoltage: null,
  externalVoltage: null,
  fuelLevel: null,
  mileage: null,
  rawData: { alarms: [] },
});

afterEach(() => vi.useRealTimers());

it('keeps lat and lon keys on a message transition, null or not, and leaves them off a sweep', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(at(0));
  await db
    .insert(vehicle)
    .values({ id: 'shape', ident: 'shape', name: 'Shape', protocol: 'jt808' });
  const saved = await saveAlert(
    {
      name: 'Shape',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      trigger: { kind: 'speed', test: 'above', above: 90 },
      timing: { ignoreUnderS: 0 },
      units: { unitIds: ['shape'], groupIds: [] },
      edges: ['start', 'end'],
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  const batch = (messages: NormalizedMessage[]) => [
    { vehicleId: 'shape', organizationId: 'shape', messages },
  ];

  const made = await new IntervalEngine(jobContext).process(
    batch([message(0, 100), message(10, 40)]),
  );
  expect(made.transitions.map((t) => t.type).sort()).toEqual([
    `alert-${saved.id}:end`,
    `alert-${saved.id}:start`,
  ]);
  for (const transition of made.transitions) {
    expect('lat' in transition).toBe(true);
    expect('lon' in transition).toBe(true);
    expect(transition.lat).toBeNull();
    expect(transition.lon).toBeNull();
  }

  vi.setSystemTime(at(20));
  const opened = await new IntervalEngine(jobContext).process(batch([message(20, 100)]));
  expect(opened.transitions.map((t) => t.type)).toEqual([`alert-${saved.id}:start`]);
  const swept = await new IntervalSweeper(jobContext).sweep(at(60));
  expect(swept.transitions).toHaveLength(1);
  for (const transition of swept.transitions) {
    expect(transition.type).toBe(`alert-${saved.id}:end`);
    expect('lat' in transition).toBe(false);
    expect('lon' in transition).toBe(false);
  }
});
