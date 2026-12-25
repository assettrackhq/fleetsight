// Real provenance screens composed without Expo's native shells or a simulator; requests are
// recorded through the client hook boundary so the suite can prove they are reads only.
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { fixtureUnit } from '@/api/navigation.fixture';
import type {
  Alert,
  AlertFiring,
  AlertFirings,
  Sensor,
  SensorDef,
  SensorDefs,
  SensorTemplate,
  SensorTemplates as SensorTemplatesAnswer,
} from '@/api/schema';
import UnitScreen from '../../app/(app)/(fleet)/unit/[id]/index';
import AlertRuleScreen from '../../app/(app)/(more)/more/alert-rule/[id]';
import AlertRulesScreen from '../../app/(app)/(more)/more/alert-rules';
import More from '../../app/(app)/(more)/more/index';
import SensorTemplateScreen from '../../app/(app)/(more)/more/sensor-template/[id]';
import SensorTemplatesScreen from '../../app/(app)/(more)/more/sensor-templates';
import { AlertRuleDetail } from './AlertRuleDetail';
import { AlertRules } from './AlertRules';
import { SensorTemplateDetail } from './SensorTemplateDetail';
import { SensorTemplates } from './SensorTemplates';
import { UnitSensorSources } from './UnitSensorSources';

interface ReadingStub {
  data?: unknown;
  error?: string | null;
  cause?: unknown;
  loading?: boolean;
  pending?: boolean;
  reload?: () => void;
}

interface RowStub {
  title?: string;
  subtitle?: string;
  value?: string;
  icon?: unknown;
  iconTone?: unknown;
  lines?: number;
  chevron?: boolean;
  onPress?: () => void;
}

const probe = vi.hoisted(() => ({
  reads: [] as { method: string; path: string }[],
  rows: [] as RowStub[],
  responses: {} as Record<string, ReadingStub>,
  go: [] as unknown[],
  id: 'rule-1',
  responsesFor: {} as Record<string, unknown>,
}));

type Children = { children?: ReactNode };

vi.mock('@/api/hooks', () => {
  const response = (path: string, options?: { params?: Record<string, string> }) => {
    probe.reads.push({ method: 'GET', path });
    const id = options?.params?.id;
    const key = id ? `${path}|${id}` : path;
    return (
      probe.responses[key] ??
      probe.responses[path] ?? {
        data: null,
        error: null,
        cause: null,
        loading: false,
        pending: false,
        reload: vi.fn(),
      }
    );
  };
  return {
    useLoad: (path: string, options?: { params?: Record<string, string> }) =>
      response(path, options),
    usePoll: (path: string, options?: { params?: Record<string, string> }) =>
      response(path, options),
    useSend: (method: string, path: string) => ({
      send: vi.fn(async () => {
        probe.reads.push({ method, path });
        return null;
      }),
      busy: false,
      error: null,
    }),
  };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.example.test',
    lost: vi.fn(),
    measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
    readerTimezone: 'UTC',
  }),
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
}));
vi.mock('@/lib/format', () => ({
  bytes: (n: number) => `${n} B`,
  convertReading: () => null,
  dayStamp: () => '2026-12-25',
  distance: (km: number) => `${km} km`,
  duration: (ms: number) => `${ms} ms`,
  since: (iso: string | null) => (iso ? `since ${iso}` : 'never'),
  speed: (kmh: number) => `${Math.round(kmh)} km/h`,
  dateTime: (iso: string, zone?: string) => `${iso} in ${zone ?? 'phone'}`,
}));
vi.mock('@/map', () => ({ FleetMap: () => null, TrackMap: () => null }));
vi.mock('@/media', () => ({ LiveView: () => null, Clip: () => null }));
vi.mock('@/flows/go', () => ({
  go: (href: unknown) => () => {
    probe.go.push(href);
  },
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: probe.id }),
  useCanGoBack: () => true,
  router: { back: vi.fn(), replace: vi.fn(), push: vi.fn() },
}));
vi.mock('react-native', () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Text: ({ children }: Children) => <span>{children}</span>,
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('@/ui', () => {
  const box = ({ children }: Children) => <div>{children}</div>;
  const label = ({ title, value, label: text, subtitle }: RowStub & { label?: string }) => (
    <div>
      {title}
      {value}
      {text}
      {subtitle}
    </div>
  );
  return {
    Page: box,
    Inset: box,
    Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
      <section>
        {title}
        {children}
        {note}
      </section>
    ),
    Missing: box,
    Refusal: box,
    Empty: box,
    Busy: ({ label: text }: { label: string }) => <span>{text}</span>,
    Button: ({ label: text }: { label: string }) => <button type="button">{text}</button>,
    ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
      probe.rows.push(props);
      return label(props);
    },
    Pill: ({ label: text }: { label: string }) => <span>{text}</span>,
    Txt: ({ children }: Children) => <span>{children}</span>,
    Row: box,
    Tap: box,
    Icon: () => null,
    TownsCredit: () => null,
  };
});

const reading = (data: unknown = null, overrides: Partial<ReadingStub> = {}): ReadingStub => ({
  data,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...overrides,
});

const entry = (overrides: Partial<SensorTemplate['entries'][number]> = {}) => ({
  id: 'entry-1',
  type: 'fuelLevel' as const,
  name: 'Fuel',
  unit: 'L',
  calibration: [],
  min: null,
  max: null,
  validator: null,
  icon: 'fuel' as const,
  digital: null,
  intervals: [],
  shown: true,
  unavailable: null,
  formulas: ['fuel'],
  channel: null,
  ...overrides,
});

const sensorTemplate = (overrides: Partial<SensorTemplate> = {}): SensorTemplate => ({
  id: 'template-1',
  name: 'N9M',
  entries: [entry()],
  units: 2,
  ...overrides,
});

const sensorDef = (overrides: Partial<SensorDef> = {}): SensorDef => ({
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

const alertRule = (overrides: Partial<Alert> = {}): Alert => ({
  id: 'rule-1',
  name: 'Speeding',
  enabled: true,
  level: 'high',
  units: { unitIds: ['unit-1'], groupIds: [] },
  trigger: { kind: 'speed', test: 'above', above: 90 },
  filters: [{ kind: 'speed', test: 'below', below: 20 }],
  timing: { forAtLeastS: 10, ignoreUnderS: 0, cooldownMin: 5, capPerDay: 3 },
  edges: ['start', 'end'],
  actions: [
    { kind: 'task', assignee: null, note: 'Call the driver' },
    {
      kind: 'email',
      to: { userIds: ['user-secret'], roles: ['owner'], groupPeople: true },
      addresses: ['ops-secret@example.test'],
      subject: 'Overspeed',
      body: 'Secret body',
    },
    { kind: 'webhook', url: 'https://hooks.example.test/secret-token' },
  ],
  activeFrom: '2026-12-01T06:00:00.000Z',
  activeTo: '2026-12-31T22:00:00.000Z',
  lastFiredAt: '2026-12-25T05:00:00.000Z',
  createdBy: null,
  createdByName: 'Console',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const firing = (overrides: Partial<AlertFiring> = {}): AlertFiring => ({
  id: 'firing-1',
  alertId: 'rule-1',
  alertName: 'Speeding',
  unitId: 'unit-1',
  unitName: 'North van',
  at: '2026-12-25T04:00:00.000Z',
  edge: 'start',
  status: 'fired',
  trigger: { speed: 95 },
  actions: [
    {
      index: 0,
      kind: 'webhook',
      status: 'done',
      tries: 1,
      result: { url: 'https://hooks.example.test/secret-token' },
      error: null,
      updatedAt: '2026-12-25T04:00:01.000Z',
    },
    {
      index: 1,
      kind: 'email',
      status: 'failed',
      tries: 2,
      result: null,
      error: 'ops-secret@example.test',
      updatedAt: '2026-12-25T04:00:02.000Z',
    },
  ],
  ...overrides,
});

const firings = (rows: AlertFiring[], total = rows.length): AlertFirings => ({
  firings: rows,
  total,
  page: 1,
  pageSize: 100,
});

const unitSensor = (overrides: Partial<Sensor> = {}): Sensor => ({
  key: 'sensor-read-1',
  label: 'Fuel',
  value: '42',
  at: null,
  type: 'fuelLevel',
  unit: 'L',
  icon: 'fuel',
  state: null,
  raw: 42,
  ...overrides,
});

beforeEach(() => {
  probe.reads.length = 0;
  probe.rows.length = 0;
  probe.go.length = 0;
  probe.responses = {};
  probe.id = 'rule-1';
  vi.clearAllMocks();
});

describe('Alert rules list', () => {
  it('lists name, level, enabled state and last firing and opens a rule read-only', () => {
    probe.responses['/v1/alerts'] = reading({ alerts: [alertRule()] });
    const markup = renderToStaticMarkup(<AlertRules />);
    expect(markup).toContain('Speeding');
    expect(markup).toContain('High');
    expect(markup).toContain('Enabled');
    expect(markup).toContain('since 2026-12-25T05:00:00.000Z');
    expect(markup).toContain('Alert rules are changed in the Routly console.');
    const row = probe.rows.find((one) => one.title === 'Speeding');
    expect(row?.subtitle).toBe('High · Enabled');
    row?.onPress?.();
    expect(probe.go).toEqual([{ pathname: '/more/alert-rule/[id]', params: { id: 'rule-1' } }]);
    expect(probe.reads).toEqual([{ method: 'GET', path: '/v1/alerts' }]);
  });

  it('shows an empty install and a refused read without pretending rules exist', () => {
    probe.responses['/v1/alerts'] = reading({ alerts: [] });
    expect(renderToStaticMarkup(<AlertRules />)).toContain('This install has no alert rules.');
    probe.responses['/v1/alerts'] = reading(null, {
      error: 'Your role does not allow this record.',
      cause: new ApiError(403, 'No'),
    });
    const refused = renderToStaticMarkup(<AlertRules />);
    expect(refused).toContain('Your role does not allow this record.');
    expect(refused).not.toContain('This install has no alert rules.');
  });
});

describe('read-only alert rule detail', () => {
  it('names condition, units, timing and action kinds in plain words and hides addresses and recipients', () => {
    probe.responses['/v1/alerts/{id}'] = reading(alertRule());
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([firing()], 2));
    const markup = renderToStaticMarkup(<AlertRuleDetail id="rule-1" />);
    expect(markup).toContain('Speed above 90 km/h');
    expect(markup).toContain('Speed below 20 km/h');
    expect(markup).toContain('Only 1 unit');
    expect(markup).toContain(
      'must hold for 10 s; waits 5 min between firings; fires at most 3 times a day',
    );
    expect(markup).toContain('Start and end');
    expect(markup).toContain('Active period');
    expect(markup).toContain(
      'From 2026-12-01T06:00:00.000Z in UTC to 2026-12-31T22:00:00.000Z in UTC',
    );
    expect(markup).not.toContain('Active hours');
    expect(markup).toContain('Creates a task');
    expect(markup).toContain('Sends an email');
    expect(markup).toContain('Calls a webhook');
    expect(markup).toContain('North van · Start');
    expect(markup).toContain('Webhook done · Email failed');
    expect(markup).toContain('Showing the latest 1 of 2 firings.');
    expect(markup).toContain('Alert rules are changed in the Routly console.');
    expect(markup).not.toContain('https://hooks.example.test/secret-token');
    expect(markup).not.toContain('ops-secret@example.test');
    expect(markup).not.toContain('user-secret');
    expect(markup).not.toContain('Secret body');
    expect(probe.reads).toEqual([
      { method: 'GET', path: '/v1/alerts/{id}' },
      { method: 'GET', path: '/v1/alerts/{id}/firings' },
    ]);
  });

  it('says when the rule is gone, loading, empty of firings or refused', () => {
    probe.responses['/v1/alerts/{id}'] = reading(null, {
      error: 'This record is no longer available.',
      cause: new ApiError(404, 'Gone'),
    });
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([]));
    expect(renderToStaticMarkup(<AlertRuleDetail id="gone" />)).toContain(
      'This alert rule no longer exists.',
    );
    probe.responses['/v1/alerts/{id}'] = reading(alertRule());
    expect(renderToStaticMarkup(<AlertRuleDetail id="rule-1" />)).toContain(
      'This rule has not fired yet.',
    );
    probe.responses['/v1/alerts/{id}'] = reading(null, { loading: true });
    expect(renderToStaticMarkup(<AlertRuleDetail id="rule-1" />)).toContain(
      'Finding the alert rule…',
    );
    probe.responses['/v1/alerts/{id}'] = reading(null, {
      error: 'The install could not be reached. Try again.',
    });
    expect(renderToStaticMarkup(<AlertRuleDetail id="rule-1" />)).toContain(
      'The install could not be reached. Try again.',
    );
  });

  it('describes a zero-timing end-only rule without saying it fires as soon as it matches', () => {
    probe.responses['/v1/alerts/{id}'] = reading(
      alertRule({
        edges: ['end'],
        timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
        trigger: { kind: 'zone', zoneIds: ['z1', 'z2'], groupIds: ['g1'], inside: false },
      }),
    );
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([]));
    const markup = renderToStaticMarkup(<AlertRuleDetail id="rule-1" />);
    expect(markup).toContain('Fires on');
    expect(markup).toContain('End');
    expect(markup).toContain('Fires as soon as the condition starts or ends');
    expect(markup).toContain('Outside all of 2 zones and 1 group; ends when back inside one');
    expect(markup).not.toContain('Fires as soon as it matches');
  });
});

describe('alert rule identity transitions', () => {
  it('hides the previous rule and its firings while a new id is pending', () => {
    probe.responses['/v1/alerts/{id}'] = reading(alertRule(), { pending: true });
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([firing()]), { pending: true });
    const markup = renderToStaticMarkup(<AlertRuleDetail id="rule-2" />);
    expect(markup).toContain('Finding the alert rule…');
    expect(markup).not.toContain('Speeding');
    expect(markup).not.toContain('Creates a task');
    expect(markup).not.toContain('North van · Start');
  });

  it('shows the new 404 rather than retained rule data', () => {
    probe.responses['/v1/alerts/{id}'] = reading(alertRule(), {
      error: 'This record is no longer available.',
      cause: new ApiError(404, 'Gone'),
    });
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([firing()]));
    const markup = renderToStaticMarkup(<AlertRuleDetail id="rule-2" />);
    expect(markup).toContain('This alert rule no longer exists.');
    expect(markup).not.toContain('Speeding');
    expect(markup).not.toContain('Creates a task');
    expect(markup).not.toContain('North van · Start');
  });

  it('shows another valid rule without the previous firing history', () => {
    const other = alertRule({
      id: 'rule-2',
      name: 'Harsh braking',
      units: { unitIds: ['unit-2'], groupIds: [] },
      trigger: { kind: 'speed', test: 'below', below: 40 },
      actions: [{ kind: 'push', to: { userIds: [], roles: ['operator'], groupPeople: false } }],
    });
    probe.responses['/v1/alerts/{id}'] = reading(other);
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([firing()]), { pending: true });
    const pending = renderToStaticMarkup(<AlertRuleDetail id="rule-2" />);
    expect(pending).toContain('Speed below 40 km/h');
    expect(pending).toContain('Sends a push notification');
    expect(pending).not.toContain('Speed above 90 km/h');
    expect(pending).not.toContain('Creates a task');
    expect(pending).toContain('Asking the install for this rule');
    expect(pending).toContain('firings…');
    expect(pending).not.toContain('North van · Start');

    probe.responses['/v1/alerts/{id}/firings'] = reading(
      firings([firing({ id: 'firing-2', alertId: 'rule-2', unitName: 'South van' })]),
    );
    const landed = renderToStaticMarkup(<AlertRuleDetail id="rule-2" />);
    expect(landed).toContain('South van · Start');
    expect(landed).not.toContain('North van · Start');
  });

  it('refuses firing history retained for another rule even when not marked pending', () => {
    probe.responses['/v1/alerts/{id}'] = reading(
      alertRule({ id: 'rule-2', name: 'Harsh braking' }),
    );
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([firing()]));
    const markup = renderToStaticMarkup(<AlertRuleDetail id="rule-2" />);
    expect(markup).toContain('Speed above 90 km/h');
    expect(markup).not.toContain('North van · Start');
    expect(markup).not.toContain('South van · Start');
    expect(markup).toContain('Asking the install for this rule');
    expect(markup).toContain('firings…');
  });
});

describe('Sensor templates', () => {
  it('lists name, units and entries, says where templates change and opens detail', () => {
    probe.responses['/v1/sensor-templates'] = reading({ templates: [sensorTemplate()] });
    const markup = renderToStaticMarkup(<SensorTemplates />);
    expect(markup).toContain('N9M');
    expect(markup).toContain('2 units · 1 entry');
    expect(markup).toContain('Sensor templates are changed in the Routly console.');
    const row = probe.rows.find((one) => one.title === 'N9M');
    row?.onPress?.();
    expect(probe.go).toEqual([
      { pathname: '/more/sensor-template/[id]', params: { id: 'template-1' } },
    ]);
    probe.responses['/v1/sensor-templates'] = reading({ templates: [] });
    expect(renderToStaticMarkup(<SensorTemplates />)).toContain(
      'This install has no sensor templates.',
    );
  });

  it('shows entries read-only and says when a template is gone or refused', () => {
    probe.responses['/v1/sensor-templates'] = reading({ templates: [sensorTemplate()] });
    const markup = renderToStaticMarkup(<SensorTemplateDetail id="template-1" />);
    expect(markup).toContain('N9M');
    expect(markup).toContain('Fuel');
    expect(markup).toContain('Fuel level · L · fuel');
    expect(markup).toContain('Sensor templates are changed in the Routly console.');
    expect(renderToStaticMarkup(<SensorTemplateDetail id="missing" />)).toContain(
      'This sensor template no longer exists.',
    );
    probe.responses['/v1/sensor-templates'] = reading({
      templates: [sensorTemplate({ entries: [] })],
    });
    expect(renderToStaticMarkup(<SensorTemplateDetail id="template-1" />)).toContain(
      'This template defines no sensors yet.',
    );
    probe.responses['/v1/sensor-templates'] = reading(null, {
      error: 'The install could not be reached. Try again.',
    });
    expect(renderToStaticMarkup(<SensorTemplateDetail id="template-1" />)).toContain(
      'The install could not be reached. Try again.',
    );
  });
});

describe('unit sensor sources', () => {
  it('names a template and links it, reads own and system sensors, and marks a gone template', () => {
    const defs: SensorDefs = {
      sensors: [
        sensorDef({
          id: 't.fuel',
          name: 'Fuel from template',
          template: { id: 'template-1', name: 'N9M' },
        }),
        sensorDef({ id: 'own', name: 'Own tank', type: 'custom' }),
        sensorDef({ id: 'sys', name: 'Speed', type: 'system', icon: 'gauge' }),
        sensorDef({
          id: 'gone',
          name: 'Old sensor',
          template: { id: 'missing', name: 'Old' },
        }),
      ],
      template: { id: 'template-1', name: 'N9M' },
      parameters: [],
    };
    probe.responses['/v1/vehicles/{id}/sensors/config'] = reading(defs);
    probe.responses['/v1/sensor-templates'] = reading({
      templates: [sensorTemplate()],
    } satisfies SensorTemplatesAnswer);
    const markup = renderToStaticMarkup(<UnitSensorSources unitId="unit-1" />);
    expect(markup).toContain('Sensor sources');
    expect(markup).toContain(
      'Sensor templates and this unit&#x27;s sensors are changed in the Routly console.',
    );
    expect(markup).toContain('Template N9M');
    expect(markup).toContain('This unit&#x27;s own sensor');
    expect(markup).toContain('System sensor');
    expect(markup).toContain('Old (no longer exists)');
    const rows = probe.rows.filter((row) =>
      ['Fuel from template', 'Own tank', 'Speed', 'Old sensor'].includes(row.title ?? ''),
    );
    expect(rows.map((row) => row.subtitle)).toEqual([
      'Template N9M',
      "This unit's own sensor",
      'System sensor',
      'Old (no longer exists)',
    ]);
    expect(rows[0]?.onPress).toBeDefined();
    expect(rows[1]?.onPress).toBeUndefined();
    expect(rows[2]?.onPress).toBeUndefined();
    expect(rows[3]?.onPress).toBeDefined();
    rows[0]?.onPress?.();
    rows[3]?.onPress?.();
    expect(probe.go).toEqual([
      { pathname: '/more/sensor-template/[id]', params: { id: 'template-1' } },
      { pathname: '/more/sensor-template/[id]', params: { id: 'missing' } },
    ]);
    expect(probe.reads).toEqual([
      { method: 'GET', path: '/v1/vehicles/{id}/sensors/config' },
      { method: 'GET', path: '/v1/sensor-templates' },
    ]);
  });

  it('renders nothing when the unit has no sensor definitions', () => {
    probe.responses['/v1/vehicles/{id}/sensors/config'] = reading({
      sensors: [],
      template: null,
      parameters: [],
    });
    expect(renderToStaticMarkup(<UnitSensorSources unitId="unit-1" />)).toBe('');
  });

  it('surfaces a config failure instead of treating it as no sensors', () => {
    probe.responses['/v1/vehicles/{id}/sensors/config'] = reading(null, {
      error: 'Your role does not allow this record.',
      cause: new ApiError(403, 'No'),
    });
    const markup = renderToStaticMarkup(<UnitSensorSources unitId="unit-1" />);
    expect(markup).toContain('Sensor sources');
    expect(markup).toContain('Your role does not allow this record.');
  });

  it('surfaces a template-list failure beside the sensor fallback names', () => {
    probe.responses['/v1/vehicles/{id}/sensors/config'] = reading({
      sensors: [
        sensorDef({
          id: 't.fuel',
          name: 'Fuel from template',
          template: { id: 'template-1', name: 'N9M' },
        }),
      ],
      template: { id: 'template-1', name: 'N9M' },
      parameters: [],
    });
    probe.responses['/v1/sensor-templates'] = reading(null, {
      error: 'The install could not be reached. Try again.',
    });
    const markup = renderToStaticMarkup(<UnitSensorSources unitId="unit-1" />);
    expect(markup).toContain('Sensor sources');
    expect(markup).toContain('Template N9M');
    expect(markup).toContain('The install could not be reached. Try again.');
  });

  it('hides a previous unit config while the new unit is pending', () => {
    probe.responses['/v1/vehicles/{id}/sensors/config'] = reading(
      {
        sensors: [sensorDef({ id: 'old', name: 'Old unit tank', type: 'custom' })],
        template: null,
        parameters: [],
      },
      { pending: true },
    );
    const markup = renderToStaticMarkup(<UnitSensorSources unitId="unit-2" />);
    expect(markup).toContain('Asking the install where this unit');
    expect(markup).not.toContain('Old unit tank');
    expect(markup).not.toContain("This unit's own sensor");
  });
});

describe('More menu and direct-link access', () => {
  it('offers Alert rules only with alerts.read and still offers Sensor templates', () => {
    probe.responses['/v1/users/allowed'] = reading({ role: 'viewer', actions: [], allowed: [] });
    const refused = renderToStaticMarkup(<More />);
    expect(refused).not.toContain('Alert rules');
    expect(refused).toContain('Sensor templates');
    probe.responses['/v1/users/allowed'] = reading({
      role: 'operator',
      actions: [],
      allowed: ['alerts.read'],
    });
    const allowed = renderToStaticMarkup(<More />);
    expect(allowed).toContain('Alert rules');
    probe.rows.find((row) => row.title === 'Alert rules')?.onPress?.();
    expect(probe.go).toEqual([{ pathname: '/more/alert-rules' }]);
  });

  it('refuses a direct rule link without alerts.read and shows the reason', () => {
    probe.responses['/v1/users/allowed'] = reading({ role: 'viewer', actions: [], allowed: [] });
    const markup = renderToStaticMarkup(<AlertRulesScreen />);
    expect(markup).toContain('This screen needs alerts.read');
    expect(markup).toContain('which your viewer role does not allow.');
    expect(markup).not.toContain('Alert rules are changed in the Routly console.');
    expect(probe.reads).toEqual([{ method: 'GET', path: '/v1/users/allowed' }]);
    const detail = renderToStaticMarkup(<AlertRuleScreen />);
    expect(detail).toContain('This screen needs alerts.read');
    expect(probe.reads).toEqual([
      { method: 'GET', path: '/v1/users/allowed' },
      { method: 'GET', path: '/v1/users/allowed' },
    ]);
  });

  it('renders guarded alert screens and unguarded template screens through their route files', () => {
    probe.responses['/v1/users/allowed'] = reading({
      role: 'operator',
      actions: [],
      allowed: ['alerts.read'],
    });
    probe.responses['/v1/alerts'] = reading({ alerts: [] });
    probe.responses['/v1/sensor-templates'] = reading({ templates: [sensorTemplate()] });
    expect(renderToStaticMarkup(<AlertRulesScreen />)).toContain(
      'This install has no alert rules.',
    );
    probe.responses['/v1/alerts/{id}'] = reading(alertRule());
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([]));
    probe.id = 'rule-1';
    expect(renderToStaticMarkup(<AlertRuleScreen />)).toContain('Speed above 90 km/h');
    expect(renderToStaticMarkup(<SensorTemplatesScreen />)).toContain('N9M');
    probe.id = 'template-1';
    expect(renderToStaticMarkup(<SensorTemplateScreen />)).toContain('Fuel level · L · fuel');
  });
});

describe('unit route identity and errors', () => {
  const unitOne = { ...fixtureUnit(1), id: 'unit-1', name: 'North van' };
  const unitTwo = { ...fixtureUnit(2), id: 'unit-2', name: 'South van' };
  const configWith = (name: string): SensorDefs => ({
    sensors: [sensorDef({ id: 'own', name, type: 'custom' })],
    template: null,
    parameters: [],
  });

  it('hides the previous unit and its sources while the new unit read is pending, then shows the new unit', () => {
    probe.id = 'unit-2';
    probe.rows.length = 0;
    probe.responses['/v1/vehicles/{id}|unit-2'] = reading(unitOne, { pending: true });
    probe.responses['/v1/vehicles/{id}/sensors|unit-2'] = reading(
      { sensors: [unitSensor({ label: 'Old unit fuel' })] },
      { pending: true },
    );
    probe.responses['/v1/vehicles/{id}/sensors/config|unit-2'] = reading(configWith('Old config'), {
      pending: true,
    });
    probe.responses['/v1/sensor-templates'] = reading({ templates: [sensorTemplate()] });
    const pending = renderToStaticMarkup(<UnitScreen />);
    expect(pending).toContain('Asking the install for this unit…');
    expect(pending).not.toContain('North van');
    expect(pending).not.toContain('Old unit fuel');
    expect(pending).not.toContain('Old config');
    expect(pending).not.toContain('Sensor sources');
    expect(probe.reads).toEqual([
      { method: 'GET', path: '/v1/vehicles/{id}' },
      { method: 'GET', path: '/v1/vehicles/{id}/sensors' },
    ]);

    probe.rows.length = 0;
    probe.reads.length = 0;
    probe.responses['/v1/vehicles/{id}|unit-2'] = reading(unitTwo);
    probe.responses['/v1/vehicles/{id}/sensors|unit-2'] = reading({
      sensors: [unitSensor({ key: 'new', label: 'New unit fuel' })],
    });
    probe.responses['/v1/vehicles/{id}/sensors/config|unit-2'] = reading(
      configWith('New config sensor'),
    );
    const landed = renderToStaticMarkup(<UnitScreen />);
    expect(landed).toContain('South van');
    expect(landed).toContain('New unit fuel');
    expect(landed).toContain('New config sensor');
    expect(landed).not.toContain('North van');
    expect(landed).not.toContain('Old unit fuel');
    expect(landed).not.toContain('Old config');
  });

  it('hides previous unit sensor readings while the new sensor read is still pending', () => {
    probe.id = 'unit-2';
    probe.responses['/v1/vehicles/{id}|unit-2'] = reading(unitTwo);
    probe.responses['/v1/vehicles/{id}/sensors|unit-2'] = reading(
      { sensors: [unitSensor({ label: 'Old unit fuel' })] },
      { pending: true },
    );
    probe.responses['/v1/vehicles/{id}/sensors/config|unit-2'] = reading(configWith('New config'));
    probe.responses['/v1/sensor-templates'] = reading({ templates: [] });
    const markup = renderToStaticMarkup(<UnitScreen />);
    expect(markup).toContain('South van');
    expect(markup).not.toContain('Old unit fuel');
  });

  it('keeps a loaded unit with an inline refusal when a same-unit poll fails', () => {
    probe.id = 'unit-2';
    probe.responses['/v1/vehicles/{id}|unit-2'] = reading(unitTwo, {
      error: 'The install could not be reached. Try again.',
      cause: new ApiError(503, 'Unavailable'),
    });
    probe.responses['/v1/vehicles/{id}/sensors|unit-2'] = reading({
      sensors: [unitSensor({ label: 'Current unit fuel' })],
    });
    probe.responses['/v1/vehicles/{id}/sensors/config|unit-2'] = reading(
      configWith('Current config sensor'),
    );
    probe.responses['/v1/sensor-templates'] = reading({ templates: [] });
    const markup = renderToStaticMarkup(<UnitScreen />);
    expect(markup).toContain('South van');
    expect(markup).toContain('The install could not be reached. Try again.');
    expect(markup).toContain('Current unit fuel');
    expect(markup).toContain('Current config sensor');
    expect(markup).not.toContain('North van');
    expect(markup).not.toContain('Back');
    expect(probe.reads.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('shows the new 404 instead of the previous unit and its sources', () => {
    probe.id = 'unit-2';
    probe.responses['/v1/vehicles/{id}|unit-2'] = reading(unitOne, {
      error: 'This record is no longer available.',
      cause: new ApiError(404, 'Gone'),
    });
    probe.responses['/v1/vehicles/{id}/sensors|unit-2'] = reading({
      sensors: [unitSensor({ label: 'Old unit fuel' })],
    });
    probe.responses['/v1/vehicles/{id}/sensors/config|unit-2'] = reading(configWith('Old config'));
    probe.responses['/v1/sensor-templates'] = reading({ templates: [sensorTemplate()] });
    const markup = renderToStaticMarkup(<UnitScreen />);
    expect(markup).toContain('This record is no longer available.');
    expect(markup).toContain('Back');
    expect(markup).not.toContain('North van');
    expect(markup).not.toContain('Old unit fuel');
    expect(markup).not.toContain('Old config');
    expect(markup).not.toContain('Sensor sources');
    expect(markup).not.toContain('Live');
    expect(markup).not.toContain('Trips');
    expect(markup).not.toContain('Find');
    expect(probe.reads.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('hides a unit answer whose id is not the route id while not pending', () => {
    probe.id = 'unit-2';
    probe.responses['/v1/vehicles/{id}|unit-2'] = reading(unitOne);
    probe.responses['/v1/vehicles/{id}/sensors|unit-2'] = reading({ sensors: [] });
    probe.responses['/v1/sensor-templates'] = reading({ templates: [] });
    const markup = renderToStaticMarkup(<UnitScreen />);
    expect(markup).toContain('Asking the install for this unit…');
    expect(markup).not.toContain('North van');
  });
});

describe('the provenance request log is read-only', () => {
  it('records only GET reads and no write to /v1/alerts or /v1/sensor-templates', () => {
    probe.responses['/v1/users/allowed'] = reading({
      role: 'operator',
      actions: [],
      allowed: ['alerts.read'],
    });
    probe.responses['/v1/alerts'] = reading({ alerts: [alertRule()] });
    probe.responses['/v1/alerts/{id}'] = reading(alertRule());
    probe.responses['/v1/alerts/{id}/firings'] = reading(firings([firing()]));
    probe.responses['/v1/sensor-templates'] = reading({ templates: [sensorTemplate()] });
    probe.responses['/v1/vehicles/{id}/sensors/config'] = reading({
      sensors: [sensorDef({ template: { id: 'template-1', name: 'N9M' } })],
      template: { id: 'template-1', name: 'N9M' },
      parameters: [],
    });
    renderToStaticMarkup(<More />);
    renderToStaticMarkup(<AlertRulesScreen />);
    renderToStaticMarkup(<AlertRuleScreen />);
    renderToStaticMarkup(<SensorTemplatesScreen />);
    renderToStaticMarkup(<SensorTemplateScreen />);
    renderToStaticMarkup(<UnitSensorSources unitId="unit-1" />);
    const allowed = new Set([
      '/v1/users/allowed',
      '/v1/alerts',
      '/v1/alerts/{id}',
      '/v1/alerts/{id}/firings',
      '/v1/sensor-templates',
      '/v1/vehicles/{id}/sensors/config',
    ]);
    expect(probe.reads.length).toBeGreaterThan(0);
    expect(probe.reads.every(({ method }) => method === 'GET')).toBe(true);
    expect(probe.reads.every(({ path }) => allowed.has(path))).toBe(true);
    expect(
      probe.reads.some(
        ({ method, path }) =>
          method !== 'GET' && (path === '/v1/alerts' || path === '/v1/sensor-templates'),
      ),
    ).toBe(false);
  });
});
