// The rows the alert editor is made of that the kit has no one row for: a number with its unit, the
// units an alert covers, several of a list, who hears it and a day.

import type { AlertAction } from '@routly/contract';
import { dayIn, dayStart, shiftDay } from '@routly/contract/plain';
import type { People, Role } from '@/api';
import { OrganizationZone } from '@/components/domain/OrganizationZone';
import { UnitPicker } from '@/components/domain/UnitPicker';
import {
  type PickGroup,
  type PickUnit,
  type UnitsPick,
  unitsLabel,
} from '@/components/domain/unitPick';
import { Users } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { LazyDayCalendar } from '@/components/ui/field/calendar-lazy';
import { calendarDay, formatDay } from '@/components/ui/field/typed';
import { MenuRow, NumberFieldRow, Options, SwitchRow } from '@/components/ui/setting-rows';
import type { Icon } from '@/components/ui/setting-rows/base';
import { ROLE_META, ROLES } from '@/domain/meta';
import { date, fieldNumber } from '@/format';
import { numberOf } from '@/lib/number';
import { m } from '@/paraglide/messages.js';
import { knowsOrganizationZone, organizationZone } from '@/readerZone';

/** A typed number as stored, undefined when unreadable; blank clears it. */
export function draftNumber(
  text: string,
  convert?: { show: (value: number) => number; store: (value: number) => number },
  signed = false,
): number | null | undefined {
  if (text.trim() === '') return null;
  const typed = numberOf(text);
  if (typed === null) return undefined;
  const next = convert ? convert.store(typed) : typed;
  if (next < 0 && !signed) return null;
  return next;
}

/**
 * A typed number, undefined when the text is not a number or reads as the same figure already
 * stored; blank clears it. A bound stored in metric is converted back through `convert`.
 */
export function typedNumber(
  text: string,
  value: number | null,
  convert?: { show: (value: number) => number; store: (value: number) => number },
  signed = false,
): number | null | undefined {
  const next = draftNumber(text, convert, signed);
  if (next === undefined) return undefined;
  // Text that reads as the same figure already stored changes nothing.
  if (value !== null && next !== null && Math.abs(next - value) < 1e-9) return undefined;
  return next;
}

/** A whole number with its unit, typed into a plain form field; empty sends null. */
export function NumberRow({
  icon,
  label,
  value,
  unit,
  none = m.common_badge_none(),
  signed,
  convert,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  value: number | null;
  /** The unit shown beside the field, where the row has one. */
  unit?: string;
  none?: string;
  /** A sensor's bound may be below zero: a temperature, a tilt. */
  signed?: boolean;
  /** A stored metric figure shown and typed in the person's units. */
  convert?: { show: (value: number) => number; store: (value: number) => number };
  onChange: (next: number | null) => void;
  disabled?: boolean;
}) {
  return (
    <NumberFieldRow
      icon={icon}
      label={label}
      value={value}
      show={convert ? (n) => fieldNumber(convert.show(n)) : undefined}
      parse={(text) => draftNumber(text, convert, signed)}
      unit={unit}
      placeholder={value === null ? none : undefined}
      disabled={disabled}
      onValue={onChange}
    />
  );
}

/** Several of a list, at least one unless `none` says what an empty choice means; the menu stays
 *  open while ticking. */
export function ManyRow<T extends string | number>({
  icon,
  label,
  options,
  value,
  none,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  options: { value: T; label: string }[];
  value: T[];
  none?: string;
  onChange: (next: T[]) => void;
  disabled?: boolean;
}) {
  const names = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  return (
    <MenuRow
      icon={icon}
      label={label}
      value={names.length ? names.join(', ') : (none ?? m.common_badge_none())}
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
            if (next.length || none !== undefined) onChange(next);
          }}
        />
      )}
    </MenuRow>
  );
}

export function UnitsRow({
  units,
  groups,
  value,
  onChange,
  disabled,
}: {
  units: PickUnit[];
  groups: PickGroup[];
  value: UnitsPick;
  onChange: (next: UnitsPick) => void;
  disabled?: boolean;
}) {
  return (
    <MenuRow
      icon={Users}
      label={m.common_term_units()}
      value={unitsLabel(units, groups, value)}
      disabled={disabled}
    >
      {() => <UnitPicker units={units} groups={groups} value={value} onChange={onChange} />}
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
 * A day of the organization's the alert starts or stops on. `end` keeps the instant the day after
 * begins, so the day picked is the last one it acts on.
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
  const zone = organizationZone();
  const shown = value ? dayIn(Date.parse(value) - (end ? 1 : 0), zone) : undefined;
  return (
    <MenuRow
      icon={icon}
      label={label}
      value={shown ? date(shown) : m.common_text_not_set()}
      // The day is saved as an instant, which a stand-in zone would put at the wrong midnight.
      disabled={disabled || !knowsOrganizationZone()}
      className="p-2"
      look="editor"
    >
      {(close) => (
        <>
          <LazyDayCalendar
            picked={calendarDay(shown)}
            from={undefined}
            to={undefined}
            marked={undefined}
            onMonth={undefined}
            zone={zone}
            onPick={(day) => {
              const first = shiftDay(formatDay(day), end ? 1 : 0);
              onChange(new Date(dayStart(first, zone)).toISOString());
              close();
            }}
          />
          <OrganizationZone />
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
