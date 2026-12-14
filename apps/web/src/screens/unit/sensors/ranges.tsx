// The sections that hold a number sensor's numbers: the intervals its value reads as, the bounds it
// is valid between, and the table it is calibrated through. A table keeps its rows as typed and
// sends the whole of it once an edit settles; a refused write reloads the sensor, and the rows
// follow what the server kept.

import type { SensorTone } from '@fleetsight-core/contract';
import * as Popover from '@radix-ui/react-popover';
import { useState } from 'react';
import { say } from '@/api';
import { TONE_DOT } from '@/components/domain/sensors/look';
import { TONE_NAME, ToneSwatches } from '@/components/domain/sensors/pickers';
import { ArrowDownToLine, ArrowUpToLine, Spline } from '@/components/icons';
import { PaneSection } from '@/components/ui/panel';
import { TextRow } from '@/components/ui/setting-rows';
import { Head } from '@/components/ui/setting-rows/base';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import {
  type IntervalRow,
  intervalRow,
  intervalsOf,
  type PointRow,
  pastedPoints,
  pointRow,
  pointsOf,
} from './calibration';
import { isDigital, type SectionProps, type Shown } from './sections';
import { CellInput, EditTable } from './table';

/** A driver reads a card, not a number; a digital sensor reads its two words. */
const numeric = (type: Shown['type']) => !isDigital(type) && type !== 'driver';

/** The contract's `sensorInterval.word` limit (packages/contract/src/sensors.ts). */
const WORD_MAX = 32;

/** Rows as typed over what the sensor holds; they start again from it when it changes to differ. */
function useRows<T, R>(
  saved: T[],
  toRow: (t: T) => R,
  wire: (rows: R[]) => T[],
  send: (next: T[]) => void,
) {
  const key = JSON.stringify(saved);
  const [rows, setRows] = useState(() => saved.map(toRow));
  const [seen, setSeen] = useState(key);
  if (key !== seen) {
    setSeen(key);
    if (JSON.stringify(wire(rows)) !== key) setRows(saved.map(toRow));
  }
  const settle = (next = rows) => {
    setRows(next);
    if (JSON.stringify(wire(next)) !== key) send(wire(next));
  };
  const edit = (i: number, patch: Partial<R>) =>
    setRows(rows.map((r, at) => (at === i ? { ...r, ...patch } : r)));
  const drop = (i: number) => settle(rows.filter((_, at) => at !== i));
  return { rows, setRows, settle, edit, drop };
}

function ToneCell({ tone, onChange }: { tone: SensorTone; onChange: (tone: SensorTone) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        data-cell
        aria-label={TONE_NAME[tone]()}
        title={TONE_NAME[tone]()}
        className="grid size-control shrink-0 place-items-center rounded-md outline-none hover:bg-muted focus-visible:bg-muted data-[state=open]:bg-muted"
      >
        <span className={cn('size-2.5 rounded-full', TONE_DOT[tone])} />
      </Popover.Trigger>
      <Popover.Portal>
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
  const t = useRows(sensor.intervals ?? [], intervalRow, intervalsOf, (intervals) =>
    change({ intervals }),
  );
  if (!numeric(sensor.type)) return null;
  return (
    <PaneSection title={m.unit_panel_reads_as()}>
      <div className="py-2">
        <EditTable
          label={m.unit_panel_reads_as()}
          columns={[
            { label: m.common_term_from(), width: '1fr' },
            { label: m.common_term_to(), width: '1fr' },
            { label: m.unit_table_word(), width: '2fr' },
          ]}
          rows={t.rows.map((r, i) => [
            <CellInput
              key="from"
              type="number"
              aria-label={m.common_term_from()}
              value={r.from}
              disabled={disabled}
              onChange={(e) => t.edit(i, { from: e.currentTarget.value })}
            />,
            <CellInput
              key="to"
              type="number"
              aria-label={m.common_term_to()}
              value={r.to}
              disabled={disabled}
              onChange={(e) => t.edit(i, { to: e.currentTarget.value })}
            />,
            <>
              {disabled ? null : (
                <ToneCell
                  tone={r.tone}
                  onChange={(tone) =>
                    t.settle(t.rows.map((x, at) => (at === i ? { ...x, tone } : x)))
                  }
                />
              )}
              <CellInput
                aria-label={m.unit_table_word()}
                value={r.word}
                maxLength={WORD_MAX}
                disabled={disabled}
                onChange={(e) => t.edit(i, { word: e.currentTarget.value })}
              />
            </>,
          ])}
          onAdd={() => t.setRows([...t.rows, NEW_INTERVAL])}
          onRemove={t.drop}
          onSettle={() => t.settle()}
          disabled={disabled}
        />
      </div>
    </PaneSection>
  );
}

const bound = (text: string) => (text && Number.isFinite(Number(text)) ? Number(text) : null);

/** Bounds and calibration. */
export function LimitsSection({ sensor, change, disabled }: SectionProps) {
  const t = useRows(sensor.calibration ?? [], pointRow, pointsOf, (calibration) =>
    change({ calibration }),
  );
  if (!numeric(sensor.type)) return null;
  const paste = (e: React.ClipboardEvent) => {
    const got = pastedPoints(e.clipboardData.getData('text'));
    if (!got) return;
    e.preventDefault();
    if ('line' in got) say(m.unit_error_paste_line({ line: got.line }));
    else t.settle(got.points.map(pointRow));
  };
  return (
    <PaneSection title={m.unit_panel_limits()}>
      <div className="grid px-2 pt-2">
        <TextRow
          icon={ArrowDownToLine}
          label={m.unit_field_min()}
          value={sensor.min == null ? '' : String(sensor.min)}
          type="number"
          mono
          onChange={(text) => change({ min: bound(text) })}
          disabled={disabled}
        />
        <TextRow
          icon={ArrowUpToLine}
          label={m.unit_field_max()}
          value={sensor.max == null ? '' : String(sensor.max)}
          type="number"
          mono
          onChange={(text) => change({ max: bound(text) })}
          disabled={disabled}
        />
        <div
          className={cn('flex h-row items-center gap-2.5 px-2 text-body', disabled && 'opacity-50')}
        >
          <Head icon={Spline} label={m.unit_field_calibration()} />
        </div>
      </div>
      <div className="pb-2">
        <EditTable
          label={m.unit_field_calibration()}
          columns={[
            { label: m.unit_table_raw(), width: '1fr' },
            { label: m.unit_field_value(), width: '1fr' },
          ]}
          rows={t.rows.map((r, i) => [
            <CellInput
              key="x"
              type="number"
              aria-label={m.unit_table_raw()}
              value={r.x}
              disabled={disabled}
              onChange={(e) => t.edit(i, { x: e.currentTarget.value })}
            />,
            <CellInput
              key="y"
              type="number"
              aria-label={m.unit_field_value()}
              value={r.y}
              disabled={disabled}
              onChange={(e) => t.edit(i, { y: e.currentTarget.value })}
            />,
          ])}
          onAdd={() => t.setRows([...t.rows, { x: '', y: '' } satisfies PointRow])}
          onRemove={t.drop}
          onSettle={() => t.settle()}
          onPaste={paste}
          disabled={disabled}
        />
      </div>
    </PaneSection>
  );
}
