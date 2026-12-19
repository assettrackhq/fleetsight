// A template entry's formulas, one row each beside the name of the sensor it gives a unit: one
// formula gives the entry's name, several give `<name> 1..n`. The owner keeps the rows as text.

import type { SensorTemplateEntry, SensorTemplateEntryPatch } from '@fleetsight/contract';
import { useContext } from 'react';
import { Sigma } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Head } from '@/components/ui/setting-rows/base';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { FormulaInput } from '@/screens/unit/sensors/formula';
import { EditTable } from '@/screens/unit/sensors/table';

/** The rows as an entry keeps them: trimmed, the empty ones left out. */
export const keptFormulas = (rows: string[]) => rows.map((f) => f.trim()).filter(Boolean);

type Entry = Pick<SensorTemplateEntry, 'type' | 'formulas'> & { channel?: number | null };

/** A lens covered entry of several formulas watches channels 1..n and names none. */
export const channelFor = (entry: Pick<Entry, 'type' | 'channel'>, formulas: string[]) =>
  entry.type === 'lensCovered' && formulas.length > 1 ? null : (entry.channel ?? null);

const same = (a: string[], b: string[]) => a.length === b.length && a.every((f, i) => f === b[i]);

/** What keeping `rows` sends: the formulas, and the channel when they change it; null for nothing. */
export function formulasPatch(entry: Entry, rows: string[]): SensorTemplateEntryPatch | null {
  const next = keptFormulas(rows);
  if (next.length === 0 || same(next, entry.formulas)) return null;
  const channel = channelFor(entry, next);
  return { formulas: next, ...(channel === (entry.channel ?? null) ? {} : { channel }) };
}

export function FormulasField({
  name,
  value,
  onChange,
  onSettle,
  parameters,
  names,
  disabled,
}: {
  /** The entry's name, which each row's sensor is named after. */
  name: string;
  value: string[];
  onChange: (rows: string[]) => void;
  /** A row was left or removed: the rows are kept. */
  onSettle: (rows: string[]) => void;
  parameters: string[];
  /** The other sensors, by name. */
  names: string[];
  disabled?: boolean;
}) {
  const flat = useContext(FlatHost);
  const label = m.settings_field_formulas();
  const set = (i: number, formula: string) =>
    onChange(value.map((f, j) => (j === i ? formula : f)));
  return (
    <div className="grid gap-1 pb-1">
      <div
        className={cn(
          'flex h-row items-center gap-2.5 text-body',
          flat ? 'px-0' : 'px-2',
          disabled && 'opacity-50',
        )}
      >
        <Head icon={Sigma} label={label} />
      </div>
      <EditTable
        label={label}
        columns={[
          { label: m.common_term_name(), width: 'minmax(0,1fr)' },
          { label: m.unit_field_formula(), width: 'minmax(0,2.5fr)' },
        ]}
        rows={value.map((formula, i) => {
          const sensor = value.length === 1 ? name : `${name} ${i + 1}`;
          return [
            <span
              key="name"
              className="truncate px-2 text-body text-muted-foreground"
              title={sensor}
            >
              {sensor}
            </span>,
            <FormulaInput
              key="formula"
              label={m.settings_field_formula_of({ name: sensor })}
              value={formula}
              onChange={(next) => set(i, next)}
              parameters={parameters}
              names={names}
              rows={1}
              disabled={disabled}
              className="w-full"
            />,
          ];
        })}
        onAdd={() => onChange([...value, ''])}
        onRemove={(i) => {
          const next = value.filter((_, j) => j !== i);
          onChange(next);
          onSettle(next);
        }}
        onSettle={() => onSettle(value)}
        min={1}
        disabled={disabled}
      />
    </div>
  );
}
