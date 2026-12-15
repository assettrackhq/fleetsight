// What an alert waits for: the trigger's own rows by kind, which edge acts, and the rows of a
// measured test and a weekly window, which a filter shares with the trigger.

import {
  ALERT_SENSOR_MAX,
  type AlertCondition,
  type AlertEdge,
  type AlertFilter,
  CAMERA_REASONS,
  SENSOR_TESTS,
  SPEED_TESTS,
} from '@fleetsight-core/contract';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpToLine,
  CalendarClock,
  CalendarDays,
  Camera,
  Flag,
  Gauge,
  ListChecks,
  Sigma,
  Video,
} from '@/components/icons';
import { Row } from '@/components/ui/field';
import { TimeField } from '@/components/ui/field/date';
import { MenuRow, Options, PickRow, SegmentRow, TextRow } from '@/components/ui/setting-rows';
import type { Icon } from '@/components/ui/setting-rows/base';
import { eventName } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import {
  dayName,
  isMoment,
  keptEnd,
  REASON_NAME,
  shownEnd,
  TRIGGER_KINDS,
  TRIGGER_NAME,
  type TriggerKind,
  triggerOf,
  withDays,
  withWindow,
} from './model';
import { NumberRow } from './rows';

/** Several of a list, at least one; the menu stays open while ticking. */
export function ManyRow<T extends string | number>({
  icon,
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  options: { value: T; label: string }[];
  value: T[];
  onChange: (next: T[]) => void;
  disabled?: boolean;
}) {
  const names = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  return (
    <MenuRow
      icon={icon}
      label={label}
      value={names.length ? names.join(', ') : m.common_badge_none()}
      disabled={disabled}
    >
      {() => (
        <Options
          options={options.map((o) => ({ value: String(o.value), label: o.label }))}
          on={(v) => value.some((x) => String(x) === v)}
          onPick={(v) =>
            onChange(
              options
                .filter((o) => (String(o.value) === v) !== value.includes(o.value))
                .map((o) => o.value),
            )
          }
        />
      )}
    </MenuRow>
  );
}

const EDGES = { start: ['start'], end: ['end'], both: ['start', 'end'] } as const;
type Edges = keyof typeof EDGES;

export function TriggerRows({
  trigger,
  edges,
  eventTypes,
  onTrigger,
  onEdges,
  disabled,
}: {
  trigger: AlertCondition;
  edges: AlertEdge[];
  eventTypes: string[];
  onTrigger: (next: AlertCondition) => void;
  onEdges: (next: AlertEdge[]) => void;
  disabled: boolean;
}) {
  const edge: Edges = edges.length === 2 ? 'both' : edges[0] === 'end' ? 'end' : 'start';
  return (
    <>
      <PickRow
        icon={Activity}
        label={m.settings_field_trigger()}
        options={TRIGGER_KINDS.map((k) => ({ value: k, label: TRIGGER_NAME[k]() }))}
        value={trigger.kind}
        onChange={(k) => k !== trigger.kind && onTrigger(triggerOf(k as TriggerKind))}
        disabled={disabled}
      />
      {trigger.kind === 'speed' || trigger.kind === 'sensor' ? (
        <MeasuredRows value={trigger} onChange={onTrigger} disabled={disabled} />
      ) : null}
      {trigger.kind === 'event' ? (
        <>
          <ManyRow
            icon={ListChecks}
            label={m.settings_field_event_types()}
            options={eventTypes.map((t) => ({ value: t, label: eventName(t) }))}
            value={trigger.types}
            onChange={(types) => onTrigger({ ...trigger, types })}
            disabled={disabled}
          />
          <NumberRow
            icon={Video}
            label={m.unit_field_channel()}
            value={trigger.channel ?? null}
            none={m.settings_select_any()}
            onChange={(n) => {
              const { channel: _, ...rest } = trigger;
              onTrigger(n && Number.isInteger(n) ? { ...rest, channel: n } : rest);
            }}
            disabled={disabled}
          />
        </>
      ) : null}
      {trigger.kind === 'camera' ? (
        <ManyRow
          icon={Camera}
          label={m.settings_field_reasons()}
          options={CAMERA_REASONS.map((r) => ({ value: r, label: REASON_NAME[r]() }))}
          value={trigger.reasons}
          onChange={(reasons) => reasons.length && onTrigger({ ...trigger, reasons })}
          disabled={disabled}
        />
      ) : null}
      {isMoment(trigger.kind) ? null : (
        <SegmentRow<Edges>
          icon={Flag}
          label={m.settings_field_acts_on()}
          value={edge}
          onChange={(next) => onEdges([...EDGES[next]])}
          options={[
            { value: 'start', label: m.common_term_start() },
            { value: 'end', label: m.common_term_end() },
            { value: 'both', label: m.settings_select_both() },
          ]}
          disabled={disabled}
        />
      )}
    </>
  );
}

type Measured = Extract<AlertFilter, { kind: 'speed' | 'sensor' }>;

const TEST_NAME: Record<(typeof SENSOR_TESTS)[number], () => string> = {
  above: m.settings_select_test_above,
  below: m.settings_select_test_below,
  between: m.settings_select_test_between,
  on: m.common_badge_on,
  off: m.common_badge_off,
  changed: m.settings_select_test_changed,
};

/** A speed or a sensor: which sensor, the test, and the bounds the test reads. */
export function MeasuredRows({
  value,
  onChange,
  disabled,
}: {
  value: Measured;
  onChange: (next: Measured) => void;
  disabled?: boolean;
}) {
  const tests = value.kind === 'speed' ? SPEED_TESTS : SENSOR_TESTS;
  const read = value.kind === 'speed' ? m.settings_text_kmh : undefined;
  const set = (patch: Partial<Measured>) => onChange({ ...value, ...patch } as Measured);
  const t = value.test;
  return (
    <>
      {value.kind === 'sensor' ? (
        <TextRow
          icon={Gauge}
          label={m.common_term_sensor()}
          value={value.sensor}
          maxLength={ALERT_SENSOR_MAX}
          onChange={(sensor) => set({ sensor })}
          disabled={disabled}
        />
      ) : null}
      <PickRow
        icon={Sigma}
        label={m.settings_field_test()}
        options={tests.map((test) => ({ value: test, label: TEST_NAME[test]() }))}
        value={t}
        onChange={(test) => set({ test } as Partial<Measured>)}
        disabled={disabled}
      />
      {t === 'above' || t === 'between' ? (
        <NumberRow
          icon={ArrowUpToLine}
          label={t === 'between' ? m.common_term_from() : m.settings_select_test_above()}
          value={value.above ?? null}
          read={read}
          onChange={(n) => set({ above: n ?? undefined })}
          disabled={disabled}
        />
      ) : null}
      {t === 'below' || t === 'between' ? (
        <NumberRow
          icon={ArrowDownToLine}
          label={t === 'between' ? m.common_term_to() : m.settings_select_test_below()}
          value={value.below ?? null}
          read={read}
          onChange={(n) => set({ below: n ?? undefined })}
          disabled={disabled}
        />
      ) : null}
      {t === 'changed' && value.kind === 'sensor' ? (
        <NumberRow
          icon={Sigma}
          label={m.settings_field_by_more_than()}
          value={value.by ?? null}
          onChange={(n) => set({ by: n ?? undefined })}
          disabled={disabled}
        />
      ) : null}
    </>
  );
}

type Schedule = Extract<AlertFilter, { kind: 'schedule' }>;
const DAYS = [1, 2, 3, 4, 5, 6, 7];

/** The weekdays and the window of the day, and whether the alert holds inside it or outside. */
export function ScheduleRows({
  value,
  onChange,
  disabled,
}: {
  value: Schedule;
  onChange: (next: Schedule) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <MenuRow
        icon={CalendarDays}
        label={m.settings_field_days()}
        value={value.days.map(dayName).join(', ')}
        disabled={disabled}
      >
        {() => (
          <Options
            options={DAYS.map((d) => ({ value: String(d), label: dayName(d) }))}
            on={(v) => value.days.includes(Number(v))}
            onPick={(v) => {
              const d = Number(v);
              const days = value.days.includes(d)
                ? value.days.filter((x) => x !== d)
                : [...value.days, d].sort();
              onChange(withDays(value, days));
            }}
          />
        )}
      </MenuRow>
      <MenuRow
        icon={CalendarClock}
        label={m.settings_field_hours()}
        value={`${value.from}–${shownEnd(value.to)}`}
        disabled={disabled}
        className="grid w-80 gap-3 p-3"
      >
        {() => (
          <div className="grid grid-cols-2 gap-2">
            <Row label={m.common_term_from()}>
              <TimeField
                value={value.from}
                onChange={(e) => onChange(withWindow(value, { from: e.currentTarget.value }))}
              />
            </Row>
            <Row label={m.common_term_to()}>
              <TimeField
                value={shownEnd(value.to)}
                onChange={(e) =>
                  onChange(withWindow(value, { to: keptEnd(e.currentTarget.value) }))
                }
              />
            </Row>
          </div>
        )}
      </MenuRow>
      <SegmentRow
        icon={CalendarClock}
        label={m.settings_field_holds()}
        disabled={disabled}
        value={value.inside ? 'inside' : 'outside'}
        onChange={(v) => onChange(withWindow(value, { inside: v === 'inside' }))}
        options={[
          { value: 'inside', label: m.settings_select_inside() },
          { value: 'outside', label: m.settings_select_outside() },
        ]}
      />
    </>
  );
}
