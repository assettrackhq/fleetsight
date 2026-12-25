// A new alert, the whole body Save sends, and the first part still missing from it. Nothing here
// renders.

import {
  ALERT_CLIP_SIDE_MAX_S,
  type Alert,
  type AlertAction,
  type AlertBody,
  type AlertFilter,
} from '@routly/contract';
import { m } from '@/paraglide/messages.js';
import {
  conditionText,
  type Draft,
  filterKindsOf,
  holds,
  isMoment,
  type Measured,
  type Places,
  triggerOf,
} from './model';

/** A new alert with the defaults that make it valid: every unit, a speed trigger at its default
 *  threshold, the usual level and a task for whoever makes it. */
export const blank = (assignee: string | null = null): Draft => ({
  id: null,
  name: '',
  enabled: true,
  level: 'medium',
  units: { unitIds: [], groupIds: [] },
  trigger: triggerOf('speed'),
  filters: [],
  timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
  edges: ['start'],
  actions: [{ kind: 'task', assignee, note: '' }],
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

const clean = <T extends AlertFilter | Draft['trigger']>(c: T): T =>
  c.kind === 'speed' || c.kind === 'sensor' ? measured(c as Measured & T) : c;

/** The words the list's Condition column shows, for a new alert whose name is still blank. */
export function conditionName(d: Draft, places: Places = new Map()): string {
  return conditionText(d.trigger, d.timing, d.edges, places);
}

/** The server's longest name; the contract does not carry this limit. */
export const NAME_MAX = 80;

/** Cuts a derived name to the limit on a word boundary, with an ellipsis. */
export function cutName(text: string, max = NAME_MAX): string {
  if (text.length <= max) return text;
  const room = text.slice(0, max - 1);
  const at = room.lastIndexOf(' ');
  const kept = (at > 0 ? room.slice(0, at) : room).trimEnd();
  return `${kept}…`;
}

/** The name an alert is saved with: the typed one, or the condition's own words while it is blank. */
export function nameOf(d: Draft, places: Places = new Map()): string {
  return d.name.trim() || cutName(conditionName(d, places));
}

const placed = (p: { zoneIds: string[]; groupIds: string[] }) =>
  p.zoneIds.length + p.groupIds.length > 0;

type Bounded = Extract<AlertFilter, { kind: 'speed' | 'sensor' }>;
const boundsMissing = (one: Bounded): boolean => {
  if (one.test === 'above') return one.above === undefined;
  if (one.test === 'below') return one.below === undefined;
  if (one.test === 'between') return one.above === undefined || one.below === undefined;
  return one.kind === 'sensor' && one.test === 'changed' ? (one.by ?? 0) <= 0 : false;
};

const recipientsOf = (
  to: { userIds: string[]; roles: string[]; groupPeople: boolean },
  addresses: string[] = [],
) => to.userIds.length + to.roles.length + (to.groupPeople ? 1 : 0) + addresses.length > 0;

function actionMissing(one: AlertAction): string | null {
  if (one.kind === 'email') {
    if (!one.subject.trim()) return m.settings_text_alert_need_subject();
    return recipientsOf(one.to, one.addresses ?? [])
      ? null
      : m.settings_text_alert_need_recipient();
  }
  if (one.kind === 'push' || one.kind === 'popup')
    return recipientsOf(one.to) ? null : m.settings_text_alert_need_recipient();
  if (one.kind === 'video') {
    if (one.channels.length === 0) return m.settings_text_alert_need_channel();
    if (one.beforeS + one.afterS === 0) return m.settings_text_alert_need_clip();
    if (one.beforeS > ALERT_CLIP_SIDE_MAX_S || one.afterS > ALERT_CLIP_SIDE_MAX_S)
      return m.settings_text_alert_need_clip_side({ max: ALERT_CLIP_SIDE_MAX_S });
    return null;
  }
  if (one.kind === 'image')
    return one.channels.length ? null : m.settings_text_alert_need_channel();
  if (one.kind === 'webhook') return one.url?.trim() ? null : m.settings_text_alert_need_url();
  return null;
}

/** The first part a save is waiting for, as the one muted line above the footer says it. */
export function missingOf(d: Draft): string | null {
  if (d.name.trim().length > NAME_MAX) return m.settings_text_alert_need_name({ max: NAME_MAX });
  const trigger = d.trigger;
  if (trigger.kind === 'zone' && !placed(trigger)) return m.settings_text_alert_need_zone();
  if (trigger.kind === 'event' && trigger.types.length === 0)
    return m.settings_text_alert_need_event_type();
  if (trigger.kind === 'sensor' && !trigger.sensor.trim())
    return m.settings_text_alert_need_sensor();
  if (trigger.kind === 'camera' && trigger.reasons.length === 0)
    return m.settings_text_alert_need_reason();
  if ((trigger.kind === 'speed' || trigger.kind === 'sensor') && boundsMissing(trigger))
    return m.settings_text_alert_need_bounds();
  const kinds = filterKindsOf(trigger.kind);
  for (const f of d.filters.filter((one) => kinds.includes(one.kind))) {
    if (f.kind === 'schedule') {
      const wholeDay = !f.inside && f.from === '00:00' && f.to === '24:00';
      if (f.from === f.to || wholeDay) return m.settings_text_alert_need_window();
    }
    if (f.kind === 'zone' && !placed(f)) return m.settings_text_alert_need_zone();
    if (f.kind === 'sensor' && !f.sensor.trim()) return m.settings_text_alert_need_sensor();
    if ((f.kind === 'speed' || f.kind === 'sensor') && boundsMissing(f))
      return m.settings_text_alert_need_bounds();
  }
  if (d.actions.length === 0) return m.settings_text_alert_need_action();
  for (const one of d.actions) {
    const need = actionMissing(one);
    if (need) return need;
  }
  if (d.activeFrom && d.activeTo && new Date(d.activeFrom) >= new Date(d.activeTo))
    return m.settings_text_alert_need_dates();
  return null;
}

/**
 * The whole alert as Save sends it, or null while a part it needs is still missing. A moment acts
 * on its start only; a moment and a connection do not hold; a filter goes only with a trigger that
 * takes it.
 */
export function bodyOf(d: Draft, places: Places = new Map()): AlertBody | null {
  if (missingOf(d)) return null;
  return bodyFrom(d, places);
}

/** The alert as the contract's body, without waiting for any part the editor still needs. */
export function bodyFrom(d: Draft, places: Places = new Map()): AlertBody {
  const name = nameOf(d, places);
  const moment = isMoment(d.trigger.kind);
  const kinds = filterKindsOf(d.trigger.kind);
  const filters = d.filters.filter((f) => kinds.includes(f.kind));
  return {
    name,
    enabled: d.enabled,
    level: d.level,
    units: ['speed', 'sensor'].includes(d.trigger.kind)
      ? d.units
      : { unitIds: d.units.unitIds, groupIds: d.units.groupIds },
    trigger: clean(d.trigger),
    filters: filters.map(clean),
    timing: holds(d.trigger.kind) ? d.timing : { ...d.timing, forAtLeastS: 0, ignoreUnderS: 0 },
    edges: moment || d.edges.length === 0 ? ['start'] : d.edges,
    actions: d.actions,
    activeFrom: d.activeFrom,
    activeTo: d.activeTo,
  };
}

/** A stored alert with its switch flipped, as the list's switch sends it. */
export function toggleBody(alert: Alert): AlertBody {
  const draft = draftOf(alert);
  /// A clip stored before the side limit is clamped so the whole body still saves.
  const actions = draft.actions.map((one) =>
    one.kind === 'video'
      ? {
          ...one,
          beforeS: Math.min(one.beforeS, ALERT_CLIP_SIDE_MAX_S),
          afterS: Math.min(one.afterS, ALERT_CLIP_SIDE_MAX_S),
        }
      : one,
  );
  return bodyFrom({ ...draft, enabled: !alert.enabled, actions });
}
