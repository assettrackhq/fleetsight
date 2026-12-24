// A number typed into a form row: valid text drafts on every keystroke, the typed text stays as
// typed until the field is left, and a unit sits beside it.

import { FieldRow } from './field-row';
import type { Icon } from './row';

const same = (left: number | null, right: number | null) =>
  left === null || right === null ? left === right : Math.abs(left - right) < 1e-9;

export function NumberFieldRow({
  icon,
  label,
  value,
  parse,
  show,
  unit,
  placeholder,
  disabled,
  mono,
  blank = true,
  onValue,
}: {
  icon: Icon;
  label: string;
  value: number | null;
  /** Parsed text: a number, null for an empty value, or undefined while it cannot be read. */
  parse: (text: string) => number | null | undefined;
  /** A stored value as it reads in the field; plain digits by default. */
  show?: (value: number) => string;
  /** A unit shown quietly beside the input and read as its description. */
  unit?: string;
  placeholder?: string;
  disabled?: boolean;
  mono?: boolean;
  blank?: boolean;
  onValue: (next: number | null) => unknown;
}) {
  const format = show ?? ((n: number) => String(n));
  const shown = value === null ? '' : format(value);
  const draft = (parsed: number | null) => {
    if (!same(parsed, value)) onValue(parsed);
  };
  return (
    <FieldRow
      icon={icon}
      label={label}
      value={shown}
      unit={unit}
      placeholder={placeholder}
      disabled={disabled}
      mono={mono}
      blank={blank}
      inputMode="decimal"
      onInput={(text) => {
        const parsed = parse(text);
        if (parsed !== undefined) draft(parsed);
      }}
      onCommit={(text) => {
        const parsed = parse(text);
        if (parsed === undefined) return false;
        const kept = parsed === null ? '' : format(parsed);
        // A valid value typed with another spelling takes the draft's display on leaving.
        if (text.trim() !== kept) return false;
        // The last keystroke drafted it already: a form that rounded or capped it holds another
        // number, which the field goes back to.
        return same(parsed, value);
      }}
    />
  );
}
