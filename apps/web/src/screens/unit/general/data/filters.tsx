// A chart's own conditions, row by row, in the menu its Filter row opens.

import { useState } from 'react';
import type { FieldCatalog, SpecCondition, SpecField } from '@/api';
import { Plus, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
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

/** "is one of" reads a comma-separated list; blank entries are not values. */
const listOf = (text: string): string[] =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');

/** While typing, the input's text stays raw; only a list is kept as the array the server needs. */
export const typedConditionValue = (op: string, typed: string): unknown =>
  op === 'in' ? listOf(typed) : typed;

/**
 * On leaving the input, a number on a numeric field is kept as a number; text fields, contains and
 * lists stay text so leading zeros, spaces and decimals are what was typed.
 */
export function committedConditionValue(
  field: SpecField | undefined,
  op: string,
  typed: string,
): unknown {
  if (op === 'in') return listOf(typed);
  if (op === 'contains' || !field || field.shape === 'text') return typed;
  const trimmed = typed.trim();
  if (trimmed === '') return typed;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : typed;
}

/** A Filter row's value: one condition read out as a phrase, more of them counted. */
export function filterSummary(conditions: SpecCondition[], fields: SpecField[]): string {
  const [only] = conditions;
  if (!only) return m.common_badge_none();
  if (conditions.length > 1) return m.common_select_filters({ count: conditions.length });
  return m.common_select_condition({
    field: fields.find((f) => f.key === only.field)?.label ?? only.field,
    op: opLabel(only.op),
    value: conditionText(only.value),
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
  const field = fields.find((f) => f.key === condition.field);
  const shown = draft ?? conditionText(condition.value);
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
            value: committedConditionValue(next, condition.op, shown),
          });
          setDraft(null);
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
          edit({ op, value: committedConditionValue(field, op, shown) });
          setDraft(null);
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
        onChange={(e) => {
          const typed = e.currentTarget.value;
          setDraft(condition.op === 'in' ? typed : null);
          edit({ value: typedConditionValue(condition.op, typed) });
        }}
        onBlur={() => {
          if (condition.op === 'in') {
            if (draft !== null)
              edit({ value: committedConditionValue(field, condition.op, draft) });
            setDraft(null);
            return;
          }
          const next = committedConditionValue(field, condition.op, shown);
          if (next !== condition.value) edit({ value: next });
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
