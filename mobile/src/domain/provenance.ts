// Read-only provenance: which alert rule or sensor template an install fact comes from, named from
// the install's own lists and said in plain words. Nothing here writes or edits: authoring stays in
// the console, and this module never reads webhook addresses or email recipients.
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
import type { Tone } from '@/theme/tokens';
import { eventLabel } from './meta';

/** One rule or template named from a list that was read. */
export interface Provenance {
  id: string;
  /** The install's name, or null while no list able to name it has been read. */
  name: string | null;
  /** A list was read and no row carries this id: the rule or template is gone. */
  gone: boolean;
}

export const ruleProvenance = (
  id: string,
  alerts: readonly Alert[] | null | undefined,
): Provenance => {
  const found = alerts?.find((alert) => alert.id === id);
  return { id, name: found?.name ?? null, gone: alerts != null && found === undefined };
};

export const templateProvenance = (
  id: string,
  templates: readonly SensorTemplate[] | null | undefined,
): Provenance => {
  const found = templates?.find((template) => template.id === id);
  return { id, name: found?.name ?? null, gone: templates != null && found === undefined };
};

/** What one sensor definition came from: a template, the unit itself, or a system sensor. */
export type SensorSource =
  | { kind: 'template'; id: string; name: string; gone: boolean }
  | { kind: 'unit' }
  | { kind: 'system' };

export const sensorSource = (
  sensor: Pick<SensorDef, 'type' | 'template'>,
  templates?: readonly SensorTemplate[] | null,
): SensorSource => {
  if (!sensor.template) return { kind: sensor.type === 'system' ? 'system' : 'unit' };
  const named = templateProvenance(sensor.template.id, templates);
  return {
    kind: 'template',
    id: sensor.template.id,
    name: named.name ?? sensor.template.name,
    gone: named.gone,
  };
};

export const sensorSourceText = (source: SensorSource): string => {
  if (source.kind === 'template')
    return source.gone ? `${source.name} (no longer exists)` : `Template ${source.name}`;
  return source.kind === 'system' ? 'System sensor' : "This unit's own sensor";
};

/** A rule or template named for any screen or search result, saying plainly when it is gone. */
export const provenanceLabel = (kind: 'rule' | 'template', provenance: Provenance): string => {
  const noun = kind === 'rule' ? 'Alert rule' : 'Sensor template';
  if (provenance.gone) return `${noun} (no longer exists)`;
  return `${noun} ${provenance.name ?? provenance.id}`;
};

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A template's name, units following it and entries, as one list row reads it. */
export const templateSummary = (template: Pick<SensorTemplate, 'entries' | 'units'>): string =>
  `${count(template.units, 'unit', 'units')} · ${count(
    template.entries.length,
    'entry',
    'entries',
  )}`;

const SENSOR_TYPE: Record<SensorTemplateEntry['type'], string> = {
  ignition: 'Ignition',
  mileage: 'Mileage',
  engineHours: 'Engine hours',
  fuelLevel: 'Fuel level',
  fuelRate: 'Fuel rate',
  fuelUsed: 'Fuel used',
  driver: 'Driver',
  privateUse: 'Private use',
  storage: 'Storage',
  lensCovered: 'Lens covered',
  counter: 'Counter',
  custom: 'Custom',
  customDigital: 'Custom digital',
};

export const sensorTypeText = (type: SensorTemplateEntry['type']): string => SENSOR_TYPE[type];

export const alertState = (enabled: boolean): { label: string; tone: Tone } =>
  enabled ? { label: 'Enabled', tone: 'success' } : { label: 'Disabled', tone: 'quiet' };

const span = (seconds: number): string => {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
};

const speedRange = (
  test: 'above' | 'below' | 'between',
  above: number | undefined,
  below: number | undefined,
  read: (kmh: number) => string,
): string => {
  if (test === 'above') return `Speed above ${read(above ?? 0)}`;
  if (test === 'below') return `Speed below ${read(below ?? 0)}`;
  return `Speed between ${read(above ?? 0)} and ${read(below ?? 0)}`;
};

const sensorTest = (
  test: 'on' | 'off' | 'above' | 'below' | 'between' | 'changed',
  above: number | undefined,
  below: number | undefined,
  by: number | undefined,
): string => {
  if (test === 'on') return 'is on';
  if (test === 'off') return 'is off';
  if (test === 'above') return `is above ${above ?? 0}`;
  if (test === 'below') return `is below ${below ?? 0}`;
  if (test === 'changed') return by === undefined ? 'changes' : `changes by ${by}`;
  return `is between ${above ?? 0} and ${below ?? 0}`;
};

const CAMERA_REASON: Record<string, string> = {
  offline: 'camera offline',
  channel_lost: 'channel lost',
  storage: 'storage problem',
  lens_covered: 'lens covered',
};

const zoneTargets = (zones: number, groups: number): string => {
  const parts: string[] = [];
  if (zones) parts.push(`${zones} zone${zones === 1 ? '' : 's'}`);
  if (groups) parts.push(`${groups} group${groups === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' and ') : 'the selected zones';
};

/** One alert trigger as a sentence, with speeds read in the reader's own units. */
export const conditionText = (
  condition: AlertCondition,
  speed: (kmh: number) => string,
): string => {
  switch (condition.kind) {
    case 'speed':
      return speedRange(condition.test, condition.above, condition.below, speed);
    case 'sensor':
      return `Sensor ${condition.sensor} ${sensorTest(
        condition.test,
        condition.above,
        condition.below,
        condition.by,
      )}`;
    case 'zone': {
      const targets = zoneTargets(condition.zoneIds.length, condition.groupIds.length);
      const several = condition.zoneIds.length + condition.groupIds.length > 1;
      if (condition.inside)
        return several
          ? `Enters one of ${targets}; ends when leaving it`
          : `Enters ${targets}; ends when leaving it`;
      // Outside holds only when the unit is outside every target, and ends back inside one.
      return several
        ? `Outside all of ${targets}; ends when back inside one`
        : `Outside ${targets}; ends when back inside it`;
    }
    case 'event': {
      const kinds = condition.types.map(eventLabel).join(', ');
      const channel = condition.channel === undefined ? '' : ` on camera ${condition.channel}`;
      return `Event ${kinds}${channel}`;
    }
    case 'trip':
      return 'A trip begins or ends';
    case 'idle':
      return 'The unit is idling';
    case 'stopped':
      return 'The unit is parked';
    case 'connection':
      return 'The unit loses connection';
    case 'camera':
      return `Camera problem: ${condition.reasons
        .map((reason) => CAMERA_REASON[reason] ?? reason)
        .join(', ')}`;
  }
};

export const unitsText = (units: AlertUnits): string => {
  const unitCount = units.unitIds.length;
  const groupCount = units.groupIds.length;
  if (!unitCount && !groupCount) return 'Every unit';
  const parts: string[] = [];
  if (unitCount) parts.push(`${unitCount} unit${unitCount === 1 ? '' : 's'}`);
  if (groupCount) parts.push(`${groupCount} group${groupCount === 1 ? '' : 's'}`);
  return `Only ${parts.join(' and ')}`;
};

/** The rule's active window as instants in the reader's zone, or null when it is always active. */
export const activeRangeText = (
  activeFrom: string | null,
  activeTo: string | null,
  when: (iso: string) => string,
): string | null => {
  if (activeFrom && activeTo) return `From ${when(activeFrom)} to ${when(activeTo)}`;
  if (activeFrom) return `From ${when(activeFrom)}`;
  if (activeTo) return `Before ${when(activeTo)}`;
  return null;
};

export const timingText = (timing: AlertTiming): string => {
  const parts: string[] = [];
  if (timing.forAtLeastS > 0) parts.push(`must hold for ${span(timing.forAtLeastS)}`);
  if (timing.ignoreUnderS > 0) parts.push(`ignores blips under ${span(timing.ignoreUnderS)}`);
  if (timing.cooldownMin > 0) parts.push(`waits ${timing.cooldownMin} min between firings`);
  if (timing.capPerDay !== null) parts.push(`fires at most ${timing.capPerDay} times a day`);
  // Edge-neutral: an end-only rule fires when the condition stops holding, not when it matches.
  return parts.length ? parts.join('; ') : 'Fires as soon as the condition starts or ends';
};

export const edgesText = (edges: readonly ('start' | 'end')[]): string => {
  if (edges.includes('start') && edges.includes('end')) return 'Start and end';
  if (edges.includes('start')) return 'Start';
  if (edges.includes('end')) return 'End';
  return 'Start and end';
};

const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const daysText = (days: readonly number[]): string => {
  const named = days.filter((day) => day >= 1 && day <= 7).sort((a, b) => a - b);
  if (named.length === 7) return 'every day';
  return named.length ? named.map((day) => DAYS[day]).join(', ') : 'no day';
};

/** One extra condition a rule requires beside its trigger, in plain words. */
export const filterText = (filter: AlertFilter, speed: (kmh: number) => string): string => {
  switch (filter.kind) {
    case 'speed':
      return speedRange(filter.test, filter.above, filter.below, speed);
    case 'sensor':
      return `Sensor ${filter.sensor} ${sensorTest(
        filter.test,
        filter.above,
        filter.below,
        filter.by,
      )}`;
    case 'zone': {
      const targets = zoneTargets(filter.zoneIds.length, filter.groupIds.length);
      const several = filter.zoneIds.length + filter.groupIds.length > 1;
      if (filter.inside) return several ? `Inside any of ${targets}` : `In ${targets}`;
      return several ? `Outside all of ${targets}` : `Outside ${targets}`;
    }
    case 'schedule':
      return `${filter.inside ? 'Within' : 'Outside'} ${daysText(filter.days)}, ${
        filter.from
      } to ${filter.to}`;
  }
};

const ACTION_KIND: Record<AlertAction['kind'], string> = {
  task: 'Task',
  email: 'Email',
  push: 'Push',
  popup: 'Popup',
  video: 'Video',
  image: 'Image',
  webhook: 'Webhook',
};

/** The action kinds in plain words. Deliberately reads only `kind`: no URL, address or recipient. */
export const actionKindText = (action: Pick<AlertAction, 'kind'>): string =>
  ACTION_KIND[action.kind];

export const actionText = (action: Pick<AlertAction, 'kind'>): string => {
  const kind = actionKindText(action);
  switch (action.kind) {
    case 'task':
      return 'Creates a task';
    case 'email':
      return 'Sends an email';
    case 'push':
      return 'Sends a push notification';
    case 'popup':
      return 'Shows a popup';
    case 'video':
      return 'Records a video';
    case 'image':
      return 'Takes an image';
    case 'webhook':
      return 'Calls a webhook';
    default:
      return `${kind} action`;
  }
};

const RUN_STATUS: Record<string, string> = {
  waiting: 'waiting',
  done: 'done',
  failed: 'failed',
  skipped: 'skipped',
  cancelled: 'cancelled',
};

/** One action of a firing: its kind and outcome only, never its result payload or error text. */
export const firingActionText = (action: AlertFiring['actions'][number]): string =>
  `${actionKindText(action)} ${RUN_STATUS[action.status] ?? action.status}`;

export const firingActionsText = (firing: Pick<AlertFiring, 'actions'>): string =>
  firing.actions.length ? firing.actions.map(firingActionText).join(' · ') : 'No actions recorded';
