// The rows that pick one of a list or several of a list, and the options their menus show.

import { Fragment, type ReactNode, useState } from 'react';
import { Check } from '@/components/icons';
import { m } from '@/paraglide/messages.js';
import { SearchField } from '../field';
import { SEARCH_FROM } from '../field/shared';
import { MENU_ROW } from '../menu';
import { MenuRow } from './menu-row';
import type { Icon } from './row';

/** `group` captions a run of options: Groups over the groups, Units over the units. `icon` leads
 *  the label: a picture of what the option is. */
type Option = { value: string; label: string; group?: string; icon?: ReactNode };

/** The options, with a search box once there are enough to need one; it matches a label or its group. */
export function Options({
  options,
  on,
  onPick,
}: {
  options: Option[];
  on: (value: string) => boolean;
  onPick: (value: string) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = options.filter(
    (o) => o.label.toLowerCase().includes(q) || o.group?.toLowerCase().includes(q),
  );
  return (
    <>
      {options.length > SEARCH_FROM ? (
        <SearchField
          aria-label={m.common_button_search()}
          placeholder={m.common_button_search()}
          autoFocus
          data-popup-search=""
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          className="mb-1"
        />
      ) : null}
      <OptionRows options={shown} on={on} onPick={onPick} />
    </>
  );
}

/** The rows of a menu of options, for a popup that does its own searching. */
export function OptionRows({
  options,
  on,
  onPick,
}: {
  options: Option[];
  on: (value: string) => boolean;
  onPick: (value: string) => void;
}) {
  return (
    <div>
      {options.map((o, i) => (
        <Fragment key={o.value}>
          {o.group && o.group !== options[i - 1]?.group ? (
            <h3 className="px-2.5 pt-2 pb-1 text-label text-muted-foreground">{o.group}</h3>
          ) : null}
          <button
            type="button"
            aria-pressed={on(o.value)}
            onClick={() => onPick(o.value)}
            className={MENU_ROW}
          >
            {o.icon}
            <span className="flex-1 truncate">{o.label}</span>
            {on(o.value) ? <Check className="size-3.5 shrink-0 text-accent" /> : null}
          </button>
        </Fragment>
      ))}
    </div>
  );
}

/** One of a list. */
export function PickRow({
  icon,
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <MenuRow
      icon={icon}
      label={label}
      disabled={disabled}
      value={options.find((o) => o.value === value)?.label}
    >
      {(close) => (
        <Options
          options={options}
          on={(v) => v === value}
          onPick={(v) => {
            onChange(v);
            close();
          }}
        />
      )}
    </MenuRow>
  );
}

/** Several of a list; none picked reads as all. The menu stays open while ticking. */
export function PickManyRow({
  icon,
  label,
  options,
  value,
  onChange,
  disabled,
  emptyLabel,
}: {
  icon: Icon;
  label: string;
  options: Option[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  /** Most scopes read an empty selection as all; an explicit recipient list names its own none. */
  emptyLabel?: string;
}) {
  const shown = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  return (
    <MenuRow
      icon={icon}
      label={label}
      disabled={disabled}
      value={shown.length === 0 ? (emptyLabel ?? m.common_select_all()) : shown.join(', ')}
    >
      {() => (
        <Options
          options={options}
          on={(v) => value.includes(v)}
          onPick={(v) =>
            onChange(
              options
                .filter((o) => (o.value === v ? !value.includes(v) : value.includes(o.value)))
                .map((o) => o.value),
            )
          }
        />
      )}
    </MenuRow>
  );
}
