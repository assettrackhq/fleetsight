import { describe, expect, test } from 'vitest';
import type {
  Alert,
  AlertAction,
  AlertCondition,
  AlertFilter,
  AlertFiring,
  AlertTiming,
  AlertUnits,
  SensorDef,
  SensorTemplate,
  SensorTemplateEntry,
} from '@/api/schema';
import {
  actionKindText,
  actionText,
  activeRangeText,
  alertState,
  conditionText,
  edgesText,
  filterText,
  firingActionsText,
  provenanceLabel,
  ruleProvenance,
  sensorSource,
  sensorSourceText,
  sensorTypeText,
  templateProvenance,
  templateSummary,
  timingText,
  unitsText,
} from './provenance';

const entry = (overrides: Partial<SensorTemplateEntry> = {}): SensorTemplateEntry => ({
  id: 'entry-1',
  type: 'fuelLevel',
  name: 'Fuel',
  unit: 'L',
  calibration: [],
  min: null,
  max: null,
  validator: null,
  icon: 'fuel',
  digital: null,
  intervals: [],
  shown: true,
  unavailable: null,
  formulas: ['fuel'],
  channel: null,
  ...overrides,
});

const template = (overrides: Partial<SensorTemplate> = {}): SensorTemplate => ({
  id: 'template-1',
  name: 'N9M',
  entries: [entry()],
  units: 2,
  ...overrides,
});

const rule = (overrides: Partial<Alert> = {}): Alert => ({
  id: 'rule-1',
  name: 'Speeding',
  enabled: true,
  level: 'high',
  units: { unitIds: ['unit-1'], groupIds: [] },
  trigger: { kind: 'speed', test: 'above', above: 90 },
  filters: [],
  timing: { forAtLeastS: 10, ignoreUnderS: 0, cooldownMin: 5, capPerDay: 3 },
  edges: ['start'],
  actions: [{ kind: 'task', assignee: null, note: 'Call the driver' }],
  activeFrom: null,
  activeTo: null,
  lastFiredAt: '2026-12-25T05:00:00.000Z',
  createdBy: null,
  createdByName: 'Console',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const sensor = (overrides: Partial<SensorDef> = {}): SensorDef => ({
  id: 'sensor-1',
  type: 'fuelLevel',
  name: 'Fuel',
  formula: 'fuel',
  unit: 'L',
  calibration: [],
  min: null,
  max: null,
  validator: null,
  icon: 'fuel',
  digital: null,
  intervals: [],
  shown: true,
  unavailable: null,
  channel: null,
  template: null,
  ...overrides,
});

const units = (overrides: Partial<AlertUnits> = {}): AlertUnits => ({
  unitIds: [],
  groupIds: [],
  ...overrides,
});

const timing = (overrides: Partial<AlertTiming> = {}): AlertTiming => ({
  forAtLeastS: 0,
  ignoreUnderS: 0,
  cooldownMin: 0,
  capPerDay: null,
  ...overrides,
});

const firingAction = (
  overrides: Partial<AlertFiring['actions'][number]> = {},
): AlertFiring['actions'][number] => ({
  index: 0,
  kind: 'task',
  status: 'done',
  tries: 1,
  result: null,
  error: null,
  updatedAt: '2026-12-25T05:00:00.000Z',
  ...overrides,
});

describe('rule and template provenance', () => {
  test('names a rule from a loaded install list and marks a missing id as gone', () => {
    expect(ruleProvenance('rule-1', [rule()])).toEqual({
      id: 'rule-1',
      name: 'Speeding',
      gone: false,
    });
    expect(ruleProvenance('gone', [rule()])).toEqual({ id: 'gone', name: null, gone: true });
    expect(ruleProvenance('rule-1', null)).toEqual({ id: 'rule-1', name: null, gone: false });
    expect(provenanceLabel('rule', ruleProvenance('rule-1', [rule()]))).toBe('Alert rule Speeding');
    expect(provenanceLabel('rule', ruleProvenance('gone', [rule()]))).toBe(
      'Alert rule (no longer exists)',
    );
    expect(provenanceLabel('rule', ruleProvenance('rule-1', null))).toBe('Alert rule rule-1');
  });

  test('names a template and marks a missing id as gone', () => {
    expect(templateProvenance('template-1', [template()])).toEqual({
      id: 'template-1',
      name: 'N9M',
      gone: false,
    });
    expect(templateProvenance('gone', [template()])).toEqual({
      id: 'gone',
      name: null,
      gone: true,
    });
    expect(provenanceLabel('template', templateProvenance('template-1', [template()]))).toBe(
      'Sensor template N9M',
    );
    expect(provenanceLabel('template', templateProvenance('gone', [template()]))).toBe(
      'Sensor template (no longer exists)',
    );
  });

  test('sensor source distinguishes a template, a unit sensor and a system sensor', () => {
    const onTemplate = sensor({ template: { id: 'template-1', name: 'N9M' } });
    expect(sensorSource(onTemplate, [template()])).toEqual({
      kind: 'template',
      id: 'template-1',
      name: 'N9M',
      gone: false,
    });
    expect(sensorSourceText(sensorSource(onTemplate, [template()]))).toBe('Template N9M');
    expect(sensorSource(onTemplate, null)).toEqual({
      kind: 'template',
      id: 'template-1',
      name: 'N9M',
      gone: false,
    });
    expect(sensorSource(onTemplate, [template({ id: 'other' })])).toEqual({
      kind: 'template',
      id: 'template-1',
      name: 'N9M',
      gone: true,
    });
    expect(sensorSourceText(sensorSource(onTemplate, [template({ id: 'other' })]))).toBe(
      'N9M (no longer exists)',
    );
    expect(sensorSource(sensor({ type: 'custom' }), [template()])).toEqual({ kind: 'unit' });
    expect(sensorSourceText({ kind: 'unit' })).toBe("This unit's own sensor");
    expect(sensorSource(sensor({ type: 'system' }), [template()])).toEqual({ kind: 'system' });
    expect(sensorSourceText({ kind: 'system' })).toBe('System sensor');
  });

  test('lists a template by units and entries in plain counts', () => {
    expect(templateSummary({ units: 1, entries: [entry()] })).toBe('1 unit · 1 entry');
    expect(templateSummary({ units: 2, entries: [entry(), entry({ id: 'entry-2' })] })).toBe(
      '2 units · 2 entries',
    );
    expect(sensorTypeText('fuelLevel')).toBe('Fuel level');
    expect(sensorTypeText('lensCovered')).toBe('Lens covered');
    expect(sensorTypeText('customDigital')).toBe('Custom digital');
  });
});

describe('alert rule wording', () => {
  const speed = (kmh: number) => `${Math.round(kmh / 1.609344)} mph`;

  test('reads each condition in plain words with speeds in the reader units', () => {
    const cases: [AlertCondition, string][] = [
      [{ kind: 'speed', test: 'above', above: 96 }, 'Speed above 60 mph'],
      [{ kind: 'speed', test: 'below', below: 48 }, 'Speed below 30 mph'],
      [{ kind: 'speed', test: 'between', above: 32, below: 80 }, 'Speed between 20 mph and 50 mph'],
      [{ kind: 'sensor', sensor: 'fuel', test: 'on' }, 'Sensor fuel is on'],
      [{ kind: 'sensor', sensor: 'fuel', test: 'off' }, 'Sensor fuel is off'],
      [{ kind: 'sensor', sensor: 'fuel', test: 'above', above: 80 }, 'Sensor fuel is above 80'],
      [{ kind: 'sensor', sensor: 'fuel', test: 'below', below: 10 }, 'Sensor fuel is below 10'],
      [
        { kind: 'sensor', sensor: 'fuel', test: 'between', above: 10, below: 90 },
        'Sensor fuel is between 10 and 90',
      ],
      [{ kind: 'sensor', sensor: 'fuel', test: 'changed' }, 'Sensor fuel changes'],
      [{ kind: 'sensor', sensor: 'fuel', test: 'changed', by: 5 }, 'Sensor fuel changes by 5'],
      [
        { kind: 'zone', zoneIds: ['z1'], groupIds: [], inside: true },
        'Enters 1 zone; ends when leaving it',
      ],
      [
        { kind: 'zone', zoneIds: ['z1', 'z2'], groupIds: [], inside: true },
        'Enters one of 2 zones; ends when leaving it',
      ],
      [
        { kind: 'zone', zoneIds: ['z1'], groupIds: [], inside: false },
        'Outside 1 zone; ends when back inside it',
      ],
      [
        { kind: 'zone', zoneIds: ['z1'], groupIds: ['g1'], inside: false },
        'Outside all of 1 zone and 1 group; ends when back inside one',
      ],
      [
        { kind: 'zone', zoneIds: ['z1', 'z2'], groupIds: ['g1'], inside: false },
        'Outside all of 2 zones and 1 group; ends when back inside one',
      ],
      [{ kind: 'event', types: ['speeding'] }, 'Event Speeding'],
      [{ kind: 'event', types: ['panic_button'], channel: 2 }, 'Event Panic button on camera 2'],
      [{ kind: 'trip' }, 'A trip begins or ends'],
      [{ kind: 'idle' }, 'The unit is idling'],
      [{ kind: 'stopped' }, 'The unit is parked'],
      [{ kind: 'connection' }, 'The unit loses connection'],
      [
        { kind: 'camera', reasons: ['offline', 'channel_lost', 'storage', 'lens_covered'] },
        'Camera problem: camera offline, channel lost, storage problem, lens covered',
      ],
    ];
    for (const [condition, expected] of cases)
      expect(conditionText(condition, speed)).toBe(expected);
    expect(conditionText({ kind: 'speed', test: 'above' }, speed)).toBe('Speed above 0 mph');
  });

  test('reads extra filters in plain words', () => {
    const cases: [AlertFilter, string][] = [
      [{ kind: 'speed', test: 'between', above: 16, below: 48 }, 'Speed between 10 mph and 30 mph'],
      [{ kind: 'sensor', sensor: 'ignition', test: 'on' }, 'Sensor ignition is on'],
      [
        { kind: 'sensor', sensor: 'ignition', test: 'changed', by: 2 },
        'Sensor ignition changes by 2',
      ],
      [{ kind: 'zone', zoneIds: ['z1'], groupIds: [], inside: true }, 'In 1 zone'],
      [
        { kind: 'zone', zoneIds: ['z1', 'z2'], groupIds: ['g1'], inside: true },
        'Inside any of 2 zones and 1 group',
      ],
      [
        { kind: 'zone', zoneIds: [], groupIds: ['g1', 'g2'], inside: false },
        'Outside all of 2 groups',
      ],
      [
        { kind: 'zone', zoneIds: ['z1', 'z2'], groupIds: ['g1'], inside: false },
        'Outside all of 2 zones and 1 group',
      ],
      [
        { kind: 'schedule', days: [1, 2, 3, 4, 5], from: '08:00', to: '18:00', inside: true },
        'Within Mon, Tue, Wed, Thu, Fri, 08:00 to 18:00',
      ],
      [
        {
          kind: 'schedule',
          days: [1, 2, 3, 4, 5, 6, 7],
          from: '00:00',
          to: '23:59',
          inside: false,
        },
        'Outside every day, 00:00 to 23:59',
      ],
      [
        { kind: 'schedule', days: [], from: '08:00', to: '18:00', inside: true },
        'Within no day, 08:00 to 18:00',
      ],
    ];
    for (const [filter, expected] of cases) expect(filterText(filter, speed)).toBe(expected);
  });

  test('reads units, timing and edges as sentences', () => {
    expect(unitsText(units())).toBe('Every unit');
    expect(unitsText(units({ unitIds: ['u1'] }))).toBe('Only 1 unit');
    expect(unitsText(units({ unitIds: ['u1'], groupIds: ['g1', 'g2'] }))).toBe(
      'Only 1 unit and 2 groups',
    );
    expect(timingText(timing())).toBe('Fires as soon as the condition starts or ends');
    expect(
      timingText(
        timing({
          forAtLeastS: 45,
          ignoreUnderS: 120,
          cooldownMin: 5,
          capPerDay: 3,
        }),
      ),
    ).toBe(
      'must hold for 45 s; ignores blips under 2 min; waits 5 min between firings; fires at most 3 times a day',
    );
    expect(timingText(timing({ forAtLeastS: 7200, cooldownMin: 90, capPerDay: 0 }))).toBe(
      'must hold for 2 h; waits 90 min between firings; fires at most 0 times a day',
    );
    expect(timingText(timing({ forAtLeastS: 3900 }))).toBe('must hold for 1 h 5 min');
    expect(edgesText(['start', 'end'])).toBe('Start and end');
    expect(edgesText(['start'])).toBe('Start');
    expect(edgesText(['end'])).toBe('End');
    expect(alertState(true)).toEqual({ label: 'Enabled', tone: 'success' });
    expect(alertState(false)).toEqual({ label: 'Disabled', tone: 'quiet' });
  });

  test('an end-only rule with zero timing stays edge-neutral', () => {
    expect(edgesText(['end'])).toBe('End');
    expect(timingText(timing())).toBe('Fires as soon as the condition starts or ends');
    expect(timingText(timing())).not.toBe('Fires as soon as it matches');
  });

  test('reads the active window as formatted instants, not daily hours', () => {
    const when = (iso: string) => `at ${iso}`;
    expect(activeRangeText(null, null, when)).toBeNull();
    expect(activeRangeText('2026-12-01T06:00:00.000Z', null, when)).toBe(
      'From at 2026-12-01T06:00:00.000Z',
    );
    expect(activeRangeText(null, '2026-12-31T22:00:00.000Z', when)).toBe(
      'Before at 2026-12-31T22:00:00.000Z',
    );
    expect(activeRangeText('2026-12-01T06:00:00.000Z', '2026-12-31T22:00:00.000Z', when)).toBe(
      'From at 2026-12-01T06:00:00.000Z to at 2026-12-31T22:00:00.000Z',
    );
  });

  test('actions show only their kind and never a webhook address or email recipient', () => {
    const actions: AlertAction[] = [
      {
        kind: 'email',
        to: { userIds: ['user-secret'], roles: ['owner'], groupPeople: true },
        addresses: ['ops-secret@example.test'],
        subject: 'Secret subject',
        body: 'Secret body',
      },
      { kind: 'webhook', url: 'https://hooks.example.test/secret-token' },
      {
        kind: 'push',
        to: { userIds: ['user-secret'], roles: ['operator'], groupPeople: false },
      },
      {
        kind: 'popup',
        to: { userIds: ['user-secret'], roles: ['viewer'], groupPeople: false },
      },
      { kind: 'task', assignee: 'user-secret', note: 'Secret note' },
      { kind: 'video', channels: [1], beforeS: 10, afterS: 10, quality: 'hd', mode: 'now' },
      { kind: 'image', channels: [1] },
    ];
    const expected = [
      'Sends an email',
      'Calls a webhook',
      'Sends a push notification',
      'Shows a popup',
      'Creates a task',
      'Records a video',
      'Takes an image',
    ];
    for (const [at, action] of actions.entries()) {
      const text = actionText(action);
      expect(text).toBe(expected[at]);
      expect(text).toBe(actionText({ kind: action.kind }));
      expect(actionKindText(action)).not.toMatch(/secret|hooks|@|user-|note/i);
    }
    expect(actionKindText({ kind: 'email' })).toBe('Email');
    expect(actionKindText({ kind: 'webhook' })).toBe('Webhook');
  });

  test('firing action wording never leaks result payloads or errors', () => {
    const firing: Pick<AlertFiring, 'actions'> = {
      actions: [
        firingAction({ kind: 'webhook', status: 'done', result: { url: 'https://secret' } }),
        firingAction({ kind: 'email', status: 'failed', error: 'user-secret@example.test' }),
        firingAction({ kind: 'task', status: 'waiting' }),
        firingAction({ kind: 'image', status: 'skipped' }),
        firingAction({ kind: 'video', status: 'cancelled' }),
      ],
    };
    const text = firingActionsText(firing);
    expect(text).toBe(
      'Webhook done · Email failed · Task waiting · Image skipped · Video cancelled',
    );
    expect(text).not.toMatch(/secret|hooks|@/i);
    expect(firingActionsText({ actions: [] })).toBe('No actions recorded');
  });

  test('a rule fixture keeps its named fields intact for callers', () => {
    const value = rule();
    expect(value.name).toBe('Speeding');
    expect(value.lastFiredAt).toBe('2026-12-25T05:00:00.000Z');
  });
});
