// An alert as the editor holds it, the body Save sends, and the words the table and the rows read
// it by. Nothing here renders, so the summary and the body are tested without a screen.

import type {
  Alert,
  AlertAction,
  AlertBody,
  AlertCondition,
  AlertEdge,
  AlertFilter,
  AlertTiming,
  CameraReason,
} from '@fleetsight-core/contract';
import { eventName } from '@/domain/meta';
import { LOCALE, span } from '@/format';
import { m } from '@/paraglide/messages.js';

/** Everything Save sends, plus the id once it is kept. */
type Whole = 'enabled' | 'units' | 'filters' | 'timing' | 'edges' | 'activeFrom' | 'activeTo';
export type Draft = Omit<AlertBody, Whole> & Pick<Alert, Whole> & { id: string | null };

export type TriggerKind = AlertCondition['kind'];
type Measured = Extract<AlertCondition, { kind: 'speed' | 'sensor' }>;

/** In the order the trigger menu lists them: what a fleet asks for most first. */
export const TRIGGER_KINDS: TriggerKind[] = [
  'speed',
  'event',
  'trip',
  'idle',
  'stopped',
  'connection',
  'camera',
  'sensor',
];

export const TRIGGER_NAME: Record<TriggerKind, () => string> = {
  speed: m.common_term_speed,
  event: m.settings_select_trigger_event,
  trip: m.common_term_trip,
  idle: m.settings_select_trigger_idle,
  stopped: m.settings_select_trigger_stopped,
  connection: m.settings_select_trigger_connection,
  camera: m.settings_select_trigger_camera,
  sensor: m.common_term_sensor,
};

export const REASON_NAME: Record<CameraReason, () => string> = {
  offline: m.common_badge_offline,
  channel_lost: m.settings_select_reason_channel_lost,
  storage: m.common_term_sd_card,
  lens_covered: m.settings_badge_lens_covered,
};

export const ACTION_NAME: Record<AlertAction['kind'], () => string> = {
  task: m.settings_select_action_task,
  email: m.common_term_email,
  push: m.settings_select_action_push,
  popup: m.settings_select_action_popup,
};

/** A moment only starts and does not hold or break. */
export const isMoment = (kind: TriggerKind) => kind === 'event';
/** A speed or sensor filter is read at a moment's time, so only a moment or a camera takes one. */
export const takesStateFilter = (kind: TriggerKind) => kind === 'event' || kind === 'camera';

export function triggerOf(kind: TriggerKind): AlertCondition {
  switch (kind) {
    case 'speed':
      return { kind, test: 'above', above: 90 };
    case 'sensor':
      return { kind, sensor: '', test: 'on' };
    case 'event':
      return { kind, types: [] };
    case 'camera':
      return { kind, reasons: ['storage'] };
    default:
      return { kind };
  }
}

export function filterOf(kind: AlertFilter['kind']): AlertFilter {
  if (kind === 'schedule')
    return { kind, days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00', inside: false };
  return triggerOf(kind) as AlertFilter;
}

export function actionOf(kind: AlertAction['kind']): AlertAction {
  const to = { userIds: [], roles: [], groupPeople: false };
  if (kind === 'task') return { kind, assignee: null, note: '' };
  if (kind === 'email') return { kind, to, addresses: [], subject: '{event} on {unit}', body: '' };
  return { kind, to };
}

export const blank = (): Draft => ({
  id: null,
  name: '',
  enabled: true,
  level: 'medium',
  units: { unitIds: [], groupIds: [] },
  trigger: triggerOf('speed'),
  filters: [],
  timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
  edges: ['start'],
  actions: [actionOf('task')],
  activeFrom: null,
  activeTo: null,
});

export function draftOf(alert: Alert): Draft {
  const {
    lastFiredAt: _,
    createdBy: _b,
    createdByName: _n,
    createdAt: _c,
    updatedAt: _u,
    ...rest
  } = alert;
  return rest;
}

/** Only the bounds the test reads: a test changed from between to above leaves no stale bound. */
function measured<T extends Measured>(c: T): T {
  const { above, below, by, ...rest } = c as T & { by?: number };
  const keep = {
    above: c.test === 'above' || c.test === 'between' ? above : undefined,
    below: c.test === 'below' || c.test === 'between' ? below : undefined,
    by: c.test === 'changed' ? by : undefined,
  };
  return {
    ...rest,
    ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v !== undefined)),
  } as unknown as T;
}

const clean = <T extends AlertCondition | AlertFilter>(c: T): T =>
  c.kind === 'speed' || c.kind === 'sensor' ? measured(c as Measured & T) : c;

/**
 * The whole alert as Save sends it, or null while it has no name or no action. A moment acts on its
 * start only and does not hold; a speed or sensor filter goes only with a moment or a camera.
 */
export function bodyOf(d: Draft): AlertBody | null {
  const name = d.name.trim();
  if (!name || d.actions.length === 0) return null;
  const moment = isMoment(d.trigger.kind);
  const state = takesStateFilter(d.trigger.kind);
  return {
    name,
    enabled: d.enabled,
    level: d.level,
    units: d.units,
    trigger: clean(d.trigger),
    filters: d.filters.filter((f) => state || f.kind === 'schedule').map(clean),
    timing: moment ? { ...d.timing, forAtLeastS: 0, ignoreUnderS: 0 } : d.timing,
    edges: moment || d.edges.length === 0 ? ['start'] : d.edges,
    actions: d.actions,
    activeFrom: d.activeFrom,
    activeTo: d.activeTo,
  };
}

const num = (n: number | undefined) => (n === undefined ? '…' : String(n));

/** "Speed above 90 km/h", "Ignition on", "Fuel between 10 and 20". */
export function measuredText(c: Measured): string {
  const what = c.kind === 'speed' ? m.common_term_speed() : c.sensor || m.common_term_sensor();
  const value = (n: number | undefined) =>
    c.kind === 'speed' ? m.settings_text_kmh({ value: num(n) }) : num(n);
  switch (c.test) {
    case 'above':
      return m.settings_text_alert_above({ what, value: value(c.above) });
    case 'below':
      return m.settings_text_alert_below({ what, value: value(c.below) });
    case 'between':
      return m.settings_text_alert_between({ what, low: num(c.above), high: value(c.below) });
    case 'on':
      return m.settings_text_alert_on({ what });
    case 'off':
      return m.settings_text_alert_off({ what });
    case 'changed':
      return m.settings_text_alert_changed({ what, value: num((c as { by?: number }).by) });
  }
}

/** The first two of a list by name, and how many more. */
function few(names: string[]): string {
  if (names.length <= 2) return names.join(', ');
  return m.labels_text_camera_reasons({
    first: names.slice(0, 2).join(', '),
    count: names.length - 2,
  });
}

/** What the trigger waits for, with no timing: the start of the sentence the table shows. */
export function triggerText(c: AlertCondition): string {
  switch (c.kind) {
    case 'speed':
    case 'sensor':
      return measuredText(c);
    case 'event':
      return c.types.length ? few(c.types.map(eventName)) : TRIGGER_NAME.event();
    case 'camera':
      return few(c.reasons.map((r) => REASON_NAME[r]()));
    default:
      return TRIGGER_NAME[c.kind]();
  }
}

/** The trigger, how long it must hold, and which edge acts: "Idling longer than 10m, when it ends". */
export function conditionText(
  trigger: AlertCondition,
  timing: Pick<AlertTiming, 'forAtLeastS'>,
  edges: AlertEdge[],
): string {
  const what = triggerText(trigger);
  if (isMoment(trigger.kind)) return what;
  const held =
    timing.forAtLeastS > 0
      ? m.settings_text_alert_longer({ what, span: span(timing.forAtLeastS * 1000) })
      : what;
  if (edges.length === 2) return m.settings_text_alert_both_edges({ what: held });
  return edges[0] === 'end' ? m.settings_text_alert_end_edge({ what: held }) : held;
}

const WEEKDAY = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', timeZone: 'UTC' });
/** Monday is 1, as the contract counts; 2024-01-01 was a Monday. */
export const dayName = (day: number) => WEEKDAY.format(Date.UTC(2024, 0, day));

/** A window ending at midnight is kept as 24:00 and shown as 00:00, the day's end, not its start. */
export const shownEnd = (to: string) => (to === '24:00' ? '00:00' : to);
export const keptEnd = (to: string) => (to === '00:00' ? '24:00' : to);

/** "Mon–Fri 08:00–17:00", or the same outside it. */
export function filterText(f: AlertFilter): string {
  if (f.kind !== 'schedule') return measuredText(f);
  const days = f.days.length === 7 ? m.settings_text_every_day() : f.days.map(dayName).join(', ');
  const window = `${days} ${f.from}–${shownEnd(f.to)}`;
  return f.inside ? window : m.settings_text_alert_outside({ window });
}
