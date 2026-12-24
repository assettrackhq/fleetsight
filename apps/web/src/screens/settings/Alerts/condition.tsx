// What an alert waits for: the trigger's own rows by kind, which edge acts, and the rows of a
// measured test and a weekly window, which a filter shares with the trigger.

import {
  ALERT_SENSOR_MAX,
  type AlertCondition,
  type AlertEdge,
  type AlertFilter,
  SENSOR_TESTS,
  SPEED_TESTS,
} from '@routly/contract';
import { CAMERA_REASONS, DEVICE_FAULTS } from '@routly/contract/plain';
import { OrganizationZone } from '@/components/domain/OrganizationZone';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpToLine,
  CalendarClock,
  CalendarDays,
  Camera,
  CircleX,
  Flag,
  Gauge,
  ListChecks,
  Sigma,
  Video,
} from '@/components/icons';
import { Row } from '@/components/ui/field';
import { TimeField } from '@/components/ui/field/date';
import { FieldRow, MenuRow, Options, PickRow } from '@/components/ui/setting-rows';
import { deviceFaultName, eventName } from '@/domain/meta';
import { readingUnits, showSpeed, storeSpeed } from '@/format';
import { m } from '@/paraglide/messages.js';
import {
  dayName,
  EVERY_DAY,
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
  wraps,
} from './model';
import { ManyRow, NumberRow } from './rows';
import { ZoneRows } from './zone';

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
            onChange={(types) => {
              const { faults, ...rest } = trigger;
              const keeps = faults && types.includes('device_fault');
              onTrigger({ ...rest, types, ...(keeps ? { faults } : {}) });
            }}
            disabled={disabled}
          />
          {trigger.types.includes('device_fault') ? (
            <ManyRow
              icon={CircleX}
              label={m.settings_field_device_faults()}
              options={DEVICE_FAULTS.map((f) => ({ value: f, label: deviceFaultName(f) }))}
              value={trigger.faults ?? []}
              none={m.settings_select_any()}
              onChange={(next) => {
                const { faults: _, ...rest } = trigger;
                onTrigger(next.length ? { ...rest, faults: next } : rest);
              }}
              disabled={disabled}
            />
          ) : null}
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
      {trigger.kind === 'zone' ? (
        <ZoneRows value={trigger} onChange={onTrigger} disabled={disabled} />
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
        <PickRow
          icon={Flag}
          label={m.settings_field_acts_on()}
          value={edge}
          onChange={(next) => onEdges([...EDGES[next as Edges]])}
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
  const convert = value.kind === 'speed' ? { show: showSpeed, store: storeSpeed } : undefined;
  const speedUnit = value.kind === 'speed' ? readingUnits().speed : undefined;
  const set = (patch: Partial<Measured>) => onChange({ ...value, ...patch } as Measured);
  const t = value.test;
  return (
    <>
      {value.kind === 'sensor' ? (
        <FieldRow
          icon={Gauge}
          label={m.common_term_sensor()}
          value={value.sensor}
          maxLength={ALERT_SENSOR_MAX}
          blank
          onInput={(sensor) => set({ sensor })}
          onCommit={(sensor) => set({ sensor })}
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
          signed={value.kind === 'sensor'}
          label={t === 'between' ? m.common_term_from() : m.settings_select_test_above()}
          value={value.above ?? null}
          unit={speedUnit}
          convert={convert}
          onChange={(n) => set({ above: n ?? undefined })}
          disabled={disabled}
        />
      ) : null}
      {t === 'below' || t === 'between' ? (
        <NumberRow
          icon={ArrowDownToLine}
          signed={value.kind === 'sensor'}
          label={t === 'between' ? m.common_term_to() : m.settings_select_test_below()}
          value={value.below ?? null}
          unit={speedUnit}
          convert={convert}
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
        // A window past midnight keeps every day, so there is nothing to pick.
        disabled={disabled || wraps(value)}
      >
        {() => (
          <Options
            options={EVERY_DAY.map((d) => ({ value: String(d), label: dayName(d) }))}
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
        look="editor"
      >
        {() => (
          <>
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
            <OrganizationZone />
          </>
        )}
      </MenuRow>
      <PickRow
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
