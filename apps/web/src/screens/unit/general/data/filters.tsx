// A chart's own conditions, row by row, in the menu its Filter row opens.

import type { MeasuredShape } from '@routly/contract';
import { fromShape, toShape } from '@routly/contract/plain';
import { useRef, useState } from 'react';
import type { FieldCatalog, SpecCondition, SpecField, SpecFilter } from '@/api';
import { Plus, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { currentMeasurement, fieldNumber } from '@/format';
import { m } from '@/paraglide/messages.js';

const OP_LABEL: Record<string, () => string> = {
  '=': m.common_term_op_is,
  '!=': m.common_term_op_is_not,
  '>': m.common_term_op_above,
  '>=': m.common_term_op_at_least,
  '<': m.common_term_op_below,
  '<=': m.common_term_op_at_most,
  in: m.common_term_op_one_of,
  contains: m.common_term_op_contains,
};
const opLabel = (op: string) => OP_LABEL[op]?.() ?? op;

/** How a value is written in its one input and in a filter's phrase. */
export const conditionText = (value: unknown): string =>
  Array.isArray(value) ? value.map(String).join(', ') : String(value ?? '');

/// "is one of" reads a comma-separated list; blank entries are not values.
const listOf = (text: string): string[] =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');

type Unit = MeasuredShape;
const unitOfKey = (key: string | undefined): Unit | null => {
  const name = key ?? '';
  if (/Kmh$/.test(name)) return 'kmh';
  if (/Km$/.test(name)) return 'km';
  if (/temperatureC$/i.test(name)) return 'celsius';
  return null;
};
const unitOf = (field: SpecField | undefined): Unit | null => unitOfKey(field?.key);

const shownNumber = (unit: Unit, n: number) => fieldNumber(toShape(unit, n, currentMeasurement()));
const storedNumber = (unit: Unit, n: number) => fromShape(unit, n, currentMeasurement());

function shownWithUnit(unit: Unit | null, value: unknown): unknown {
  if (!unit) return value;
  if (typeof value === 'number') return shownNumber(unit, value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const n = Number(trimmed);
    return trimmed !== '' && Number.isFinite(n) ? shownNumber(unit, n) : value;
  }
  if (Array.isArray(value)) {
    return value.map((one) => {
      if (typeof one === 'number') return shownNumber(unit, one);
      if (typeof one === 'string') {
        const trimmed = one.trim();
        const n = Number(trimmed);
        return trimmed !== '' && Number.isFinite(n) ? shownNumber(unit, n) : one;
      }
      return one;
    });
  }
  return value;
}

/// A stored filter value as the person reads it; a distance, speed or temperature comes out in their unit.
export function shownConditionValue(field: SpecField | undefined, value: unknown): unknown {
  return shownWithUnit(unitOf(field), value);
}

/** While typing, the input's text stays raw; only a list is kept as the array the server needs. */
export const typedConditionValue = (op: string, typed: string): unknown =>
  op === 'in' ? listOf(typed) : typed;

/**
 * On leaving the input, a number on a numeric field is kept as a number; text fields, contains and
 * lists stay text so leading zeros, spaces and decimals are what was typed. A distance, speed or
 * temperature is kept in the metric unit the server reads.
 */
export function committedConditionValue(
  field: SpecField | undefined,
  op: string,
  typed: string,
): unknown {
  const unit = unitOf(field);
  if (op === 'in') {
    const list = listOf(typed);
    if (!unit) return list;
    return list.map((part) => {
      const n = Number(part);
      return Number.isFinite(n) ? String(storedNumber(unit, n)) : part;
    });
  }
  if (op === 'contains' || !field || field.shape === 'text') return typed;
  const trimmed = typed.trim();
  if (trimmed === '') return typed;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return typed;
  return unit ? storedNumber(unit, n) : n;
}

/**
 * The value after picking a field or operator: a typed draft is committed in the new shape, and
 * an untouched row keeps its stored metric value when the unit stays the same, reshaping only
 * between a single value and a list. When the unit differs or one side has none, the shown text is
 * committed against the new field instead.
 */
export function changedConditionValue(
  condition: SpecCondition,
  field: SpecField | undefined,
  op: string,
  draft: string | null,
): unknown {
  if (draft !== null) return committedConditionValue(field, op, draft);
  const from = unitOfKey(condition.field);
  const to = unitOf(field);
  if (from !== to) {
    const shown = conditionText(shownWithUnit(from, condition.value));
    return committedConditionValue(field, op, shown);
  }
  const value = condition.value;
  if (op === 'in') {
    if (Array.isArray(value)) return value;
    return value === '' || value === undefined ? [] : [value];
  }
  return Array.isArray(value) ? (value[0] ?? '') : value;
}

/// The stored value a filter's input takes on each keystroke.
function typingConditionValue(field: SpecField | undefined, op: string, typed: string): unknown {
  const unit = unitOf(field);
  if (!unit) return typedConditionValue(op, typed);
  if (op === 'in') return committedConditionValue(field, op, typed);
  const trimmed = typed.trim();
  if (trimmed === '') return typed;
  const n = Number(trimmed);
  return Number.isFinite(n) ? storedNumber(unit, n) : typed;
}

/** A Filter row's value: one condition read out as a phrase, more of them counted. */
/** A filter is a single condition, or an `all`/`any` branch the flat editor leaves as it is. */
export const isCondition = (filter: SpecFilter): filter is SpecCondition => 'field' in filter;

export function filterSummary(conditions: SpecFilter[], fields: SpecField[]): string {
  const [only] = conditions;
  if (!only) return m.common_badge_none();
  if (conditions.length > 1 || !isCondition(only))
    return m.common_select_filters({ count: conditions.length });
  const field = fields.find((f) => f.key === only.field);
  return m.common_select_condition({
    field: field?.label ?? only.field,
    op: opLabel(only.op),
    value: conditionText(shownConditionValue(field, only.value)),
  });
}

function ConditionRow({
  condition,
  fields,
  catalog,
  onChange,
  onRemove,
}: {
  condition: SpecCondition;
  fields: SpecField[];
  catalog: FieldCatalog;
  onChange: (next: SpecCondition) => void;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const baseline = useRef<{ text: string; value: unknown } | null>(null);
  const field = fields.find((f) => f.key === condition.field);
  const shown = draft ?? conditionText(shownConditionValue(field, condition.value));
  const edit = (patch: Partial<SpecCondition>) => onChange({ ...condition, ...patch });
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Select
        aria-label={m.unit_field_field()}
        value={condition.field}
        className="w-auto"
        onChange={(e) => {
          const key = e.currentTarget.value;
          const next = fields.find((f) => f.key === key);
          edit({
            field: key,
            value: changedConditionValue(condition, next, condition.op, draft),
          });
          setDraft(null);
          baseline.current = null;
        }}
      >
        {fields.map((field) => (
          <option key={field.key} value={field.key}>
            {field.label}
          </option>
        ))}
      </Select>
      <Select
        aria-label={m.common_term_operator()}
        value={condition.op}
        className="w-auto"
        onChange={(e) => {
          const op = e.currentTarget.value;
          edit({ op, value: changedConditionValue(condition, field, op, draft) });
          setDraft(null);
          baseline.current = null;
        }}
      >
        {catalog.ops.map((op) => (
          <option key={op} value={op}>
            {opLabel(op)}
          </option>
        ))}
      </Select>
      <Input
        aria-label={m.unit_field_value()}
        className="w-28"
        value={shown}
        onFocus={() => {
          baseline.current = {
            text: conditionText(shownConditionValue(field, condition.value)),
            value: condition.value,
          };
        }}
        onChange={(e) => {
          const typed = e.currentTarget.value;
          setDraft(typed);
          const base = baseline.current;
          if (base && typed === base.text) {
            edit({ value: base.value });
            return;
          }
          edit({ value: typingConditionValue(field, condition.op, typed) });
        }}
        onBlur={() => {
          if (draft === null) return;
          const base = baseline.current;
          if (base && draft === base.text) {
            if (condition.value !== base.value) edit({ value: base.value });
            setDraft(null);
            baseline.current = null;
            return;
          }
          const next = committedConditionValue(field, condition.op, draft);
          if (next !== condition.value) edit({ value: next });
          setDraft(null);
          baseline.current = null;
        }}
      />
      <Button variant="ghost" size="sm" aria-label={m.unit_tip_drop_condition()} onClick={onRemove}>
        <X className="size-3.5" />
      </Button>
    </div>
  );
}

export function WidgetFilters({
  conditions,
  setConditions,
  fields,
  catalog,
}: {
  conditions: SpecCondition[];
  setConditions: (next: SpecCondition[]) => void;
  fields: SpecField[];
  catalog: FieldCatalog;
}) {
  return (
    <div className="space-y-1.5">
      {conditions.map((condition, index) => (
        // A condition is its position: two filters on the same field are a real thing.
        <ConditionRow
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          key={index}
          condition={condition}
          fields={fields}
          catalog={catalog}
          onChange={(next) =>
            setConditions(conditions.map((one, at) => (at === index ? next : one)))
          }
          onRemove={() => setConditions(conditions.filter((_, at) => at !== index))}
        />
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          setConditions([...conditions, { field: fields[0]?.key ?? 'unitId', op: '=', value: '' }])
        }
      >
        <Plus className="size-3.5" /> {m.unit_button_add_filter()}
      </Button>
    </div>
  );
}
