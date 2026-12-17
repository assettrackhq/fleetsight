// One alert beside the list, in When / If / For / Then: the units it covers, what it waits for and
// the states beside it, how long and how often, then its level and what it does in order. An action
// or a filter opens one step down with the alert's name as the way back, and so does Test, which runs
// the alert as it stands over one unit's history. Nothing is kept until Save, which sends the whole
// alert.

import { type AlertAction, LEVELS, type Level } from '@fleetsight/contract';
import { type ReactNode, useState } from 'react';
import type { People } from '@/api';
import {
  CalendarDays,
  Hash,
  Hourglass,
  ListChecks,
  Plus,
  RotateCcwClock,
  Shield,
  Split,
  Timer,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { deleteItem, type MenuItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, PaneSection, TitleInput } from '@/components/ui/panel';
import { ActionRow, SegmentRow } from '@/components/ui/setting-rows';
import { LEVEL_META } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { TriggerRows } from './condition';
import {
  ACTION_NAME,
  actionOf,
  type Draft,
  filterKindsOf,
  filterOf,
  filterText,
  holds,
} from './model';
import {
  ACTION_ICON,
  actionValue,
  type CameraUnit,
  FILTER_ICON,
  FILTER_NAME,
  type Open,
  PartPanel,
} from './parts';
import { DayRow, NumberRow, UnitsRow } from './rows';
import { TestPanel } from './test';
import { usePlaces } from './zone';

type Named = { id: string; name: string };

const Rows = ({ children }: { children: ReactNode }) => (
  <div className="grid px-2 py-2">{children}</div>
);

export function AlertPanel({
  edit,
  people,
  units,
  groups,
  eventTypes,
  mayWrite,
  busy,
  ready,
  dirty,
  onChange,
  onClose,
  onSave,
  onDelete,
  items,
}: {
  edit: Draft;
  people: People['users'];
  units: CameraUnit[];
  groups: Named[];
  eventTypes: string[];
  mayWrite: boolean;
  /** A write is in flight: Save waits for it, or a second click would make a second alert. */
  busy: boolean;
  /** Named and with an action, so Save has something to send. */
  ready: boolean;
  dirty: boolean;
  onChange: (patch: Partial<Draft>) => void;
  onClose: () => void;
  onSave: () => void;
  onDelete: () => void;
  /** The ⋯ rows ahead of Delete. */
  items: MenuItem[];
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const [dropping, setDropping] = useState(false);
  const [testing, setTesting] = useState(false);
  const places = usePlaces().names;
  const off = !mayWrite;
  const { trigger, timing } = edit;
  const time = (patch: Partial<Draft['timing']>) => onChange({ timing: { ...timing, ...patch } });
  const footer = mayWrite ? (
    <div className="flex justify-end gap-2">
      <Button variant="ghost" onClick={onClose}>
        {m.common_button_cancel()}
      </Button>
      <Button variant="accent" disabled={busy || !ready || !dirty} onClick={onSave}>
        {m.common_button_save()}
      </Button>
    </div>
  ) : null;
  const name = edit.name.trim() || m.settings_title_new_alert();

  if (testing)
    return (
      <TestPanel
        edit={edit}
        units={units}
        name={name}
        onBack={() => setTesting(false)}
        onClose={onClose}
      />
    );
  if (open && edit[open.list][open.index])
    return (
      <PartPanel
        open={open}
        onOpen={setOpen}
        edit={edit}
        name={name}
        people={people}
        units={units}
        mayWrite={mayWrite}
        footer={footer}
        onChange={onChange}
        onClose={onClose}
      />
    );

  const filterKinds = filterKindsOf(trigger.kind);
  const add = <K extends 'actions' | 'filters'>(list: K, item: Draft[K][number]) => {
    onChange({ [list]: [...edit[list], item] });
    setOpen({ list, index: edit[list].length });
  };

  return (
    <Panel
      title={
        mayWrite ? (
          <TitleInput
            value={edit.name}
            placeholder={m.settings_title_new_alert()}
            autoFocus={!edit.id}
            onChange={(e) => onChange({ name: e.currentTarget.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        ) : (
          edit.name
        )
      }
      foldable={false}
      expandable={false}
      onClose={onClose}
      footer={footer}
      menu={
        items.length || mayWrite ? (
          <MoreMenu
            items={[
              ...items,
              ...(mayWrite
                ? [
                    {
                      label: m.settings_tab_test(),
                      icon: <ListChecks />,
                      disabled: !ready,
                      onSelect: () => setTesting(true),
                    },
                  ]
                : []),
              ...(mayWrite && edit.id ? [deleteItem(() => setDropping(true))] : []),
            ]}
          />
        ) : null
      }
    >
      <PaneSection title={m.settings_panel_alert_when()}>
        <Rows>
          <UnitsRow
            units={units}
            groups={groups}
            value={edit.units}
            onChange={(next) => onChange({ units: next })}
            disabled={off}
          />
        </Rows>
      </PaneSection>
      <PaneSection title={m.settings_panel_alert_if()}>
        <Rows>
          <TriggerRows
            trigger={trigger}
            edges={edit.edges}
            eventTypes={eventTypes}
            onTrigger={(next) => onChange({ trigger: next })}
            onEdges={(edges) => onChange({ edges })}
            disabled={off}
          />
          {edit.filters.map((f, index) =>
            filterKinds.includes(f.kind) ? (
              <ActionRow
                // biome-ignore lint/suspicious/noArrayIndexKey: filters have no id; the place is the identity.
                key={index}
                icon={FILTER_ICON[f.kind]}
                label={filterText(f, places)}
                onClick={() => setOpen({ list: 'filters', index })}
              />
            ) : null,
          )}
        </Rows>
        {mayWrite && filterKinds.length ? (
          <AddMenu
            label={m.settings_button_add_filter()}
            items={filterKinds.map((k) => {
              const I = FILTER_ICON[k];
              return {
                label: FILTER_NAME[k](),
                icon: <I />,
                onSelect: () => add('filters', filterOf(k)),
              };
            })}
          />
        ) : null}
      </PaneSection>
      <PaneSection title={m.settings_panel_alert_for()}>
        <Rows>
          {holds(trigger.kind) ? (
            <>
              <NumberRow
                icon={Timer}
                label={m.settings_field_longer_than()}
                value={timing.forAtLeastS}
                read={m.settings_text_seconds}
                onChange={(n) => time({ forAtLeastS: Math.round(n ?? 0) })}
                disabled={off}
              />
              <NumberRow
                icon={Split}
                label={m.settings_field_ignore_breaks()}
                value={timing.ignoreUnderS}
                read={m.settings_text_seconds}
                onChange={(n) => time({ ignoreUnderS: Math.round(n ?? 0) })}
                disabled={off}
              />
            </>
          ) : null}
          <NumberRow
            icon={Hourglass}
            label={m.settings_field_cooldown()}
            value={timing.cooldownMin}
            read={m.settings_text_minutes}
            onChange={(n) => time({ cooldownMin: Math.round(n ?? 0) })}
            disabled={off}
          />
          <NumberRow
            icon={Hash}
            label={m.settings_field_cap_per_day()}
            value={timing.capPerDay}
            onChange={(n) => time({ capPerDay: n && n >= 1 ? Math.round(n) : null })}
            disabled={off}
          />
          <DayRow
            icon={CalendarDays}
            label={m.settings_field_active_from()}
            value={edit.activeFrom}
            onChange={(activeFrom) => onChange({ activeFrom })}
            disabled={off}
          />
          <DayRow
            icon={RotateCcwClock}
            label={m.settings_field_active_to()}
            value={edit.activeTo}
            end
            onChange={(activeTo) => onChange({ activeTo })}
            disabled={off}
          />
        </Rows>
      </PaneSection>
      <PaneSection title={m.settings_panel_alert_then()}>
        <Rows>
          <SegmentRow<Level>
            icon={Shield}
            label={m.settings_field_level()}
            value={edit.level}
            onChange={(level) => onChange({ level })}
            options={LEVELS.map((l) => ({ value: l, label: LEVEL_META[l].label }))}
            disabled={off}
          />
          {edit.actions.map((a, index) => (
            <ActionRow
              // biome-ignore lint/suspicious/noArrayIndexKey: actions have no id; the order is the identity.
              key={index}
              icon={ACTION_ICON[a.kind]}
              label={ACTION_NAME[a.kind]()}
              value={actionValue(a, people)}
              onClick={() => setOpen({ list: 'actions', index })}
            />
          ))}
        </Rows>
        {mayWrite ? (
          <AddMenu
            label={m.settings_button_add_action()}
            items={(Object.keys(ACTION_ICON) as AlertAction['kind'][]).map((k) => {
              const I = ACTION_ICON[k];
              return {
                label: ACTION_NAME[k](),
                icon: <I />,
                onSelect: () => add('actions', actionOf(k)),
              };
            })}
          />
        ) : null}
      </PaneSection>
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        onConfirm={() => {
          // Closed first: a refusal shows on the page, which the dialog would cover.
          setDropping(false);
          onDelete();
        }}
        title={m.common_dialog_delete_name({ name: edit.name })}
        verb={m.common_dialog_delete_confirm()}
        danger
      />
    </Panel>
  );
}

function AddMenu({ label, items }: { label: string; items: MenuItem[] }) {
  return (
    <div className="px-4 pb-3">
      <MoreMenu
        trigger={
          <Button variant="outline" size="sm">
            <Plus className="size-4" />
            {label}
          </Button>
        }
        items={items}
      />
    </div>
  );
}
