// The body of every popup that picks units: search, filters by model and group, the picks as chips
// and the list. Nothing picked is every unit.

import { useState } from 'react';
import { X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PRESSABLE_CHIP } from '@/components/ui/chip';
import { SearchField, Select } from '@/components/ui/field';
import { RetryProblem } from '@/components/ui/notice';
import { OptionRows } from '@/components/ui/setting-rows';
import { scopeIds } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';
import {
  addUnits,
  GROUP,
  type PickGroup,
  type PickUnit,
  shownUnits,
  togglePick,
  type UnitsPick,
} from './unitPick';
import { UnitVehicle } from './vehicle-icon';

/** The "All" row's value: no unit id is empty. */
const ALL = '';

export function UnitPicker({
  units,
  groups = [],
  value,
  onChange,
  pickGroups = true,
  one = false,
  oneGroup = false,
  groupsError = null,
  onRetryGroups,
}: {
  units: PickUnit[];
  groups?: PickGroup[];
  value: UnitsPick;
  onChange: (next: UnitsPick) => void;
  /** Off where the pick holds units only: groups then filter the list and are not rows of it. */
  pickGroups?: boolean;
  /** Exactly one unit: no "All", no groups and no chips. */
  one?: boolean;
  /** Exactly one group: search and chips, but no unit rows, filters or "All". */
  oneGroup?: boolean;
  /** The groups request failed: the group filter is missing, so say why and offer the retry. */
  groupsError?: string | null;
  onRetryGroups?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [model, setModel] = useState('');
  const [groupId, setGroupId] = useState('');

  const shown = oneGroup ? [] : shownUnits(units, groups, { query, model, groupId });
  const filtered = model !== '' || groupId !== '';
  const narrowed = query.trim() !== '' || filtered;
  const models = oneGroup
    ? []
    : [...new Set(units.map((u) => u.model).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const toggle = (picked: string) => {
    if (one) return onChange({ unitIds: [picked], groupIds: [] });
    if (picked === ALL) return onChange({ unitIds: [], groupIds: [] });
    if (oneGroup) {
      const id = picked.slice(GROUP.length);
      return onChange({ unitIds: [], groupIds: value.groupIds.includes(id) ? [] : [id] });
    }
    onChange(togglePick(units, groups, value, picked));
  };

  const chips = [
    ...groups
      .filter((g) => value.groupIds.includes(g.id))
      .map((g) => ({ value: GROUP + g.id, name: g.name })),
    ...units
      .filter((u) => value.unitIds.includes(u.id))
      .map((u) => ({ value: u.id, name: u.name })),
  ];
  const covered = scopeIds(value.unitIds, value.groupIds, groups);
  const groupRows =
    oneGroup || (pickGroups && !one && !filtered)
      ? groups.filter((g) => g.name.toLowerCase().includes(query.trim().toLowerCase()))
      : [];
  const options = [
    ...(narrowed || one || oneGroup ? [] : [{ value: ALL, label: m.common_select_all() }]),
    ...groupRows.map((g) => ({
      value: GROUP + g.id,
      label: g.name,
      group: m.common_term_groups(),
    })),
    ...shown.map((u) => ({
      value: u.id,
      label: u.name,
      icon: <UnitVehicle id={u.id} size={16} />,
      group: groupRows.length ? m.common_term_units() : undefined,
    })),
  ];

  return (
    <div className="w-72 max-w-full">
      <SearchField
        aria-label={oneGroup ? m.parts_field_unit_group() : m.parts_field_name_or_plate()}
        placeholder={oneGroup ? m.parts_field_unit_group() : m.parts_field_name_or_plate()}
        autoFocus
        data-popup-search=""
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        className="mb-1"
      />
      <div className="mb-1 flex gap-1">
        {models.length > 1 ? (
          <Select
            aria-label={m.common_term_model()}
            value={model}
            onChange={(e) => setModel(e.currentTarget.value)}
            className="min-w-0 flex-1"
          >
            <option value="">{m.parts_select_all_models()}</option>
            {models.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        ) : null}
        {groups.length && !oneGroup ? (
          <Select
            aria-label={m.parts_field_unit_group()}
            value={groupId}
            onChange={(e) => setGroupId(e.currentTarget.value)}
            className="min-w-0 flex-1"
          >
            <option value="">{m.parts_select_all_groups()}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      <RetryProblem
        error={groupsError ? m.parts_error_groups_load() : null}
        onRetry={onRetryGroups}
        className="mb-1 space-y-2 px-2.5 py-1"
      />
      {chips.length && !one ? (
        <div className="mb-1 border-b border-border pb-1">
          <div className="flex items-center justify-between gap-2 pl-2.5">
            <span className="text-label text-muted-foreground">
              {m.parts_text_units_selected({ count: covered?.length ?? 0 })}
            </span>
            <Button variant="ghost" size="sm" onClick={() => toggle(ALL)}>
              {m.common_button_clear()}
            </Button>
          </div>
          <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto px-2.5 py-1 pointer-coarse:max-h-40">
            {chips.map((chip) => (
              <button
                key={chip.value}
                type="button"
                aria-label={m.parts_button_remove_pick({ name: chip.name })}
                onClick={() => toggle(chip.value)}
                className={PRESSABLE_CHIP}
              >
                <span className="max-w-40 truncate">{chip.name}</span>
                <X />
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {narrowed && shown.length && !one && !oneGroup ? (
        <Button
          variant="outline"
          size="sm"
          className="mb-1 w-full"
          onClick={() => onChange(addUnits(units, value, shown))}
        >
          {m.parts_button_select_all_found({ count: shown.length })}
        </Button>
      ) : null}
      <OptionRows
        options={options}
        on={(id) =>
          id === ALL
            ? chips.length === 0
            : id.startsWith(GROUP)
              ? value.groupIds.includes(id.slice(GROUP.length))
              : value.unitIds.includes(id)
        }
        onPick={toggle}
      />
      {options.length === 0 && !(oneGroup && groupsError) ? (
        <p className="px-2.5 py-2 text-label text-muted-foreground">
          {oneGroup ? m.parts_empty_no_groups_match() : m.parts_empty_no_units_match()}
        </p>
      ) : null}
    </div>
  );
}
