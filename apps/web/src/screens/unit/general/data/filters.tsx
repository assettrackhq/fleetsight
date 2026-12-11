// A chart's own conditions, row by row, in the menu its Filter row opens.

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

/** A Filter row's value: one condition read out as a phrase, more of them counted. */
export function filterSummary(conditions: SpecCondition[], fields: SpecField[]): string {
  const [only] = conditions;
  if (!only) return m.common_badge_none();
  if (conditions.length > 1) return m.common_select_filters({ count: conditions.length });
  return m.common_select_condition({
    field: fields.find((f) => f.key === only.field)?.label ?? only.field,
    op: opLabel(only.op),
    value: String(only.value ?? ''),
  });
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
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <div key={index} className="flex flex-wrap items-center gap-1.5">
          <Select
            aria-label={m.unit_field_field()}
            value={condition.field}
            className="w-auto"
            onChange={(e) =>
              setConditions(
                conditions.map((one, at) =>
                  at === index ? { ...one, field: e.currentTarget.value } : one,
                ),
              )
            }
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
            onChange={(e) =>
              setConditions(
                conditions.map((one, at) =>
                  at === index ? { ...one, op: e.currentTarget.value } : one,
                ),
              )
            }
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
            value={String(condition.value ?? '')}
            onChange={(e) => {
              const typed = e.currentTarget.value;
              const asNumber = Number(typed);
              setConditions(
                conditions.map((one, at) =>
                  at === index
                    ? {
                        ...one,
                        // A number typed into a number field is a number: the compiler
                        // compares `severity > 3`, not `severity > "3"`.
                        value: typed !== '' && Number.isFinite(asNumber) ? asNumber : typed,
                      }
                    : one,
                ),
              );
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            aria-label={m.unit_tip_drop_condition()}
            onClick={() => setConditions(conditions.filter((_, at) => at !== index))}
          >
            <X className="size-3.5" />
          </Button>
        </div>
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
