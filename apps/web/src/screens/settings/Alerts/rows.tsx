// The rows the alert editor is made of that the kit has no one row for: a number with its unit, the
// units an alert covers, several of a list, who hears it and a day.

import type { AlertAction } from '@routly/contract';
import type { People, Role } from '@/api';
import { type UnitsPick, unitsLabel } from '@/components/domain/UnitsField';
import { Users } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { LazyDayCalendar } from '@/components/ui/field/calendar-lazy';
import { MenuRow, Options, SwitchRow, TextEdit } from '@/components/ui/setting-rows';
import type { Icon } from '@/components/ui/setting-rows/base';
import { ROLE_META, ROLES } from '@/domain/meta';
import { date, fieldNumber } from '@/format';
import { numberOf } from '@/lib/number';
import { m } from '@/paraglide/messages.js';

type Named = { id: string; name: string };

/**
 * A typed number, undefined when the text is not a number and the saved bound stands. A bound
 * stored in metric is converted back through `convert`; blank clears it.
 */
export function typedNumber(
  text: string,
  value: number | null,
  convert?: { show: (value: number) => number; store: (value: number) => number },
  signed = false,
): number | null | undefined {
  if (text.trim() === '') return null;
  const typed = numberOf(text);
  if (typed === null) return undefined;
  const next = convert ? convert.store(typed) : typed;
  if (next < 0 && !signed) return null;
  // Text that reads as the same figure already stored changes nothing.
  if (value !== null && Math.abs(next - value) < 1e-9) return undefined;
  return next;
}

/** A whole number with its unit; empty reads as `none` and sends null. */
export function NumberRow({
  icon,
  label,
  value,
  read,
  none = m.common_badge_none(),
  signed,
  convert,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  value: number | null;
  read?: (p: { value: string }) => string;
  none?: string;
  /** A sensor's bound may be below zero: a temperature, a tilt. */
  signed?: boolean;
  /** A stored metric figure shown and typed in the person's units. */
  convert?: { show: (value: number) => number; store: (value: number) => number };
  onChange: (next: number | null) => void;
  disabled?: boolean;
}) {
  const display = (n: number) => (convert ? fieldNumber(convert.show(n)) : String(n));
  const shown = value === null ? none : read ? read({ value: display(value) }) : display(value);
  return (
    <MenuRow
      icon={icon}
      label={label}
      value={shown}
      disabled={disabled}
      className="w-72 p-2"
      look="editor"
    >
      {(close) => (
        <TextEdit
          label={label}
          value={value === null ? '' : display(value)}
          inputMode="decimal"
          close={close}
          onChange={(text) => {
            const next = typedNumber(text, value, convert, signed);
            if (next !== undefined) onChange(next);
          }}
        />
      )}
    </MenuRow>
  );
}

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
          onPick={(v) => {
            const next = options
              .filter((o) => (String(o.value) === v) !== value.includes(o.value))
              .map((o) => o.value);
            if (next.length) onChange(next);
          }}
        />
      )}
    </MenuRow>
  );
}

const ALL = '';
const GROUP = 'group:';

/** All units, groups, or units by name, in one list as the fleet-wide chip offers them. */
export function UnitsRow({
  units,
  groups,
  value,
  onChange,
  disabled,
}: {
  units: Named[];
  groups: Named[];
  value: UnitsPick;
  onChange: (next: UnitsPick) => void;
  disabled?: boolean;
}) {
  const flip = (list: Named[], ids: string[], id: string) =>
    list.filter((x) => (x.id === id ? !ids.includes(id) : ids.includes(x.id))).map((x) => x.id);
  const none = value.unitIds.length === 0 && value.groupIds.length === 0;
  const options = [
    { value: ALL, label: m.common_select_all() },
    ...groups.map((g) => ({ value: GROUP + g.id, label: g.name, group: m.common_term_groups() })),
    ...units.map((u) => ({ value: u.id, label: u.name, group: m.common_term_units() })),
  ];
  return (
    <MenuRow
      icon={Users}
      label={m.common_term_units()}
      value={unitsLabel(units, groups, value)}
      disabled={disabled}
    >
      {() => (
        <Options
          options={options}
          on={(v) =>
            v === ALL
              ? none
              : v.startsWith(GROUP)
                ? value.groupIds.includes(v.slice(GROUP.length))
                : value.unitIds.includes(v)
          }
          onPick={(v) => {
            if (v === ALL) return onChange({ unitIds: [], groupIds: [] });
            if (v.startsWith(GROUP))
              return onChange({
                ...value,
                groupIds: flip(groups, value.groupIds, v.slice(GROUP.length)),
              });
            onChange({ ...value, unitIds: flip(units, value.unitIds, v) });
          }}
        />
      )}
    </MenuRow>
  );
}

export type Recipients = Extract<AlertAction, { kind: 'email' }>['to'];

/** Roles and people in one list, then whether the people who look after the unit's groups hear it. */
export function RecipientRows({
  value,
  people,
  onChange,
  disabled,
}: {
  value: Recipients;
  people: People['users'];
  onChange: (next: Recipients) => void;
  disabled?: boolean;
}) {
  const roleNames = value.roles.map((r) => ROLE_META[r].label);
  const names = people.filter((p) => value.userIds.includes(p.id)).map((p) => p.name);
  const picked = [...roleNames, ...names];
  const options = [
    ...ROLES.map((r) => ({
      value: `role:${r}`,
      label: ROLE_META[r].label,
      group: m.settings_term_roles(),
    })),
    ...people.map((p) => ({ value: p.id, label: p.name, group: m.settings_term_people() })),
  ];
  const toggle = <T,>(list: T[], one: T) =>
    list.includes(one) ? list.filter((x) => x !== one) : [...list, one];
  return (
    <>
      <MenuRow
        icon={Users}
        label={m.common_term_to()}
        value={picked.length ? picked.join(', ') : m.common_badge_none()}
        disabled={disabled}
      >
        {() => (
          <Options
            options={options}
            on={(v) =>
              v.startsWith('role:')
                ? value.roles.includes(v.slice(5) as Role)
                : value.userIds.includes(v)
            }
            onPick={(v) =>
              onChange(
                v.startsWith('role:')
                  ? { ...value, roles: toggle(value.roles, v.slice(5) as Role) }
                  : { ...value, userIds: toggle(value.userIds, v) },
              )
            }
          />
        )}
      </MenuRow>
      <SwitchRow
        icon={Users}
        label={m.settings_field_group_people()}
        checked={value.groupPeople}
        onChange={(groupPeople) => onChange({ ...value, groupPeople })}
        disabled={disabled}
      />
    </>
  );
}

/**
 * A day the alert starts or stops on. `end` keeps the instant the day after begins, so the day
 * picked is the last one it acts on.
 */
export function DayRow({
  icon,
  label,
  value,
  end,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  value: string | null;
  end?: boolean;
  onChange: (next: string | null) => void;
  disabled?: boolean;
}) {
  const shown = value ? new Date(new Date(value).getTime() - (end ? 1 : 0)) : undefined;
  return (
    <MenuRow
      icon={icon}
      label={label}
      value={shown ? date(shown) : m.common_text_not_set()}
      disabled={disabled}
      className="p-2"
      look="editor"
    >
      {(close) => (
        <>
          <LazyDayCalendar
            picked={shown}
            from={undefined}
            to={undefined}
            marked={undefined}
            onMonth={undefined}
            onPick={(day) => {
              onChange(
                new Date(
                  day.getFullYear(),
                  day.getMonth(),
                  day.getDate() + (end ? 1 : 0),
                ).toISOString(),
              );
              close();
            }}
          />
          {value ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange(null);
                close();
              }}
              className="mt-1 w-full"
            >
              {m.common_button_clear()}
            </Button>
          ) : null}
        </>
      )}
    </MenuRow>
  );
}
