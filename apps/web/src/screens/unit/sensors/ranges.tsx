// The sections that hold a number sensor's numbers: the intervals its value reads as, the bounds it
// is valid between, and the table it is calibrated through. A table keeps its rows as typed and
// sends the whole of it once an edit settles; a refused write reloads the sensor, and the rows
// follow what the server kept.

import * as Popover from '@radix-ui/react-popover';
import type { SensorTone } from '@routly/contract';
import { SENSOR_WORD_MAX } from '@routly/contract/plain';
import { useContext, useState } from 'react';
import { say } from '@/api';
import { TONE_DOT } from '@/components/domain/sensors/look';
import { TONE_NAME, ToneSwatches } from '@/components/domain/sensors/pickers';
import { ArrowDownToLine, ArrowUpToLine, Spline } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { useLayer } from '@/components/ui/field/shared';
import { PaneSection } from '@/components/ui/panel';
import { NumberFieldRow, SectionRows, TextRow } from '@/components/ui/setting-rows';
import { Head, type Icon } from '@/components/ui/setting-rows/base';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import {
  boundOf,
  entriesAfter,
  type IntervalRow,
  intervalRow,
  intervalsWire,
  numberOf,
  type PointRow,
  pastedPoints,
  pointRow,
  pointsWire,
  type RowEntry,
  same,
  settledEntries,
  stableKey,
} from './calibration';
import { isDigital, type SectionProps, type Shown } from './sections';
import { CellInput, EditTable } from './table';

/** A driver reads a card, not a number; a digital sensor reads its two words. */
const numeric = (type: Shown['type']) => !isDigital(type) && type !== 'driver';

/** Rows as typed over what the sensor holds; they start again from it when it changes to differ. */
function useRows<T, R extends Record<string, string>>(
  saved: T[],
  toRow: (t: T) => R,
  wire: (entries: RowEntry<T, R>[]) => T[],
  send: (next: T[]) => void,
) {
  const key = stableKey(saved);
  const [entries, setEntries] = useState<RowEntry<T, R>[]>(() =>
    saved.map((t) => ({ row: toRow(t), saved: t })),
  );
  const [seen, setSeen] = useState(key);
  if (key !== seen) {
    setSeen(key);
    setEntries(entriesAfter(entries, saved, toRow, wire));
  }
  const rows = entries.map((e) => e.row);
  const commit = (next: RowEntry<T, R>[]) => {
    setEntries(next);
    const out = wire(next);
    if (!same(out, saved)) send(out);
  };
  const settle = () => commit(settledEntries(entries, toRow, wire));
  const edit = (i: number, patch: Partial<R>) =>
    setEntries(entries.map((e, at) => (at === i ? { ...e, row: { ...e.row, ...patch } } : e)));
  const update = (i: number, patch: Partial<R>) =>
    commit(entries.map((e, at) => (at === i ? { ...e, row: { ...e.row, ...patch } } : e)));
  const add = (row: R) => setEntries([...entries, { row, saved: null }]);
  const drop = (i: number) => commit(entries.filter((_, at) => at !== i));
  const replaceAll = (next: R[]) => commit(next.map((row) => ({ row, saved: null })));
  return { rows, edit, update, add, drop, settle, replaceAll };
}

/** Settles the table once focus leaves it, not on a move between its own cells. */
const settleOnLeave = (settle: () => void) => (e: React.FocusEvent<HTMLFieldSetElement>) => {
  const next = e.relatedTarget;
  if (!(next instanceof Node) || !e.currentTarget.contains(next)) settle();
};

function ToneCell({
  tone,
  onChange,
  disabled,
}: {
  tone: SensorTone;
  onChange: (tone: SensorTone) => void;
  disabled?: boolean;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        data-cell
        disabled={disabled}
        aria-label={TONE_NAME[tone]()}
        title={TONE_NAME[tone]()}
        className="grid size-control shrink-0 place-items-center rounded-md outline-none hover:bg-muted focus-visible:bg-muted data-[state=open]:bg-muted"
      >
        <span className={cn('size-2.5 rounded-full', TONE_DOT[tone])} />
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 rounded-md border border-border bg-card p-1 shadow-pop"
        >
          <ToneSwatches
            value={tone}
            onChange={(next) => {
              onChange(next);
              setOpen(false);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const NEW_INTERVAL: IntervalRow = { from: '', to: '', word: '', tone: 'neutral' };

/** A number sensor's "Reads as": the intervals, first match wins. */
export function IntervalsSection({ sensor, change, disabled }: SectionProps) {
  const t = useRows(sensor.intervals ?? [], intervalRow, intervalsWire, (intervals) =>
    change({ intervals }),
  );
  if (!numeric(sensor.type)) return null;
  return (
    <PaneSection title={m.unit_panel_reads_as()}>
      <fieldset className="m-0 min-w-0 border-0 p-0 py-2" onBlur={settleOnLeave(t.settle)}>
        <EditTable
          label={m.unit_panel_reads_as()}
          columns={[
            { label: m.common_term_from(), width: '1fr' },
            { label: m.common_term_to(), width: '1fr' },
            { label: '', width: 'auto' },
            { label: m.unit_table_word(), width: '2fr' },
          ]}
          rows={t.rows.map((r, i) => [
            <CellInput
              key="from"
              inputMode="decimal"
              aria-label={m.common_term_from()}
              value={r.from}
              disabled={disabled}
              onChange={(e) => t.edit(i, { from: e.currentTarget.value })}
            />,
            <CellInput
              key="to"
              inputMode="decimal"
              aria-label={m.common_term_to()}
              value={r.to}
              disabled={disabled}
              onChange={(e) => t.edit(i, { to: e.currentTarget.value })}
            />,
            <ToneCell
              key="tone"
              tone={r.tone}
              disabled={disabled}
              onChange={(tone) => t.update(i, { tone })}
            />,
            <CellInput
              key="word"
              aria-label={m.unit_table_word()}
              value={r.word}
              maxLength={SENSOR_WORD_MAX}
              disabled={disabled}
              onChange={(e) => t.edit(i, { word: e.currentTarget.value })}
            />,
          ])}
          onAdd={() => t.add(NEW_INTERVAL)}
          onRemove={t.drop}
          disabled={disabled}
        />
      </fieldset>
    </PaneSection>
  );
}

/** One of the numeric bounds: a dialog on a kept sensor, a plain field in a new one's form. */
function BoundRow({
  icon,
  label,
  value,
  onChange,
  disabled,
  form,
}: {
  icon: Icon;
  label: string;
  value: number | null;
  onChange: (next: number | null) => unknown;
  disabled?: boolean;
  form: boolean;
}) {
  const shown = value == null ? '' : String(value);
  if (form)
    return (
      <NumberFieldRow
        icon={icon}
        label={label}
        value={value}
        parse={(text) => {
          if (text.trim() === '') return null;
          const next = numberOf(text);
          return next === null ? undefined : next;
        }}
        disabled={disabled}
        onValue={onChange}
      />
    );
  return (
    <TextRow
      icon={icon}
      label={label}
      value={shown}
      inputMode="decimal"
      mono
      validate={(text) =>
        text.trim() !== '' && numberOf(text) === null ? m.settings_error_number() : null
      }
      onChange={(text) => {
        const next = boundOf(text, value);
        if (next !== value) return onChange(next);
      }}
      disabled={disabled}
    />
  );
}

/** Bounds and calibration. */
export function LimitsSection({ sensor, change, disabled, form }: SectionProps) {
  const flat = useContext(FlatHost);
  const t = useRows(sensor.calibration ?? [], pointRow, pointsWire, (calibration) =>
    change({ calibration }),
  );
  if (!numeric(sensor.type)) return null;
  const paste = (e: React.ClipboardEvent) => {
    const got = pastedPoints(e.clipboardData.getData('text'));
    if (!got) return;
    e.preventDefault();
    if ('line' in got) say(m.unit_error_paste_line({ line: got.line }));
    else t.replaceAll(got.points.map(pointRow));
  };
  return (
    <PaneSection title={m.unit_panel_limits()}>
      <SectionRows className="pt-2 pb-0">
        <BoundRow
          icon={ArrowDownToLine}
          label={m.unit_field_min()}
          value={sensor.min ?? null}
          onChange={(min) => change({ min })}
          disabled={disabled}
          form={form}
        />
        <BoundRow
          icon={ArrowUpToLine}
          label={m.unit_field_max()}
          value={sensor.max ?? null}
          onChange={(max) => change({ max })}
          disabled={disabled}
          form={form}
        />
        <div
          className={cn(
            'flex h-row items-center gap-2.5 text-body',
            flat ? 'px-0' : 'px-2',
            disabled && 'opacity-50',
          )}
        >
          <Head icon={Spline} label={m.unit_field_calibration()} />
        </div>
      </SectionRows>
      <fieldset className="m-0 min-w-0 border-0 p-0 pb-2" onBlur={settleOnLeave(t.settle)}>
        <EditTable
          label={m.unit_field_calibration()}
          columns={[
            { label: m.unit_table_raw(), width: '1fr' },
            { label: m.unit_field_value(), width: '1fr' },
          ]}
          rows={t.rows.map((r, i) => [
            <CellInput
              key="x"
              inputMode="decimal"
              aria-label={m.unit_table_raw()}
              value={r.x}
              disabled={disabled}
              onChange={(e) => t.edit(i, { x: e.currentTarget.value })}
            />,
            <CellInput
              key="y"
              inputMode="decimal"
              aria-label={m.unit_field_value()}
              value={r.y}
              disabled={disabled}
              onChange={(e) => t.edit(i, { y: e.currentTarget.value })}
            />,
          ])}
          onAdd={() => t.add({ x: '', y: '' } satisfies PointRow)}
          onRemove={t.drop}
          onPaste={paste}
          disabled={disabled}
        />
      </fieldset>
    </PaneSection>
  );
}
