import { useState } from 'react';
import type { People } from '@/api';
import { DriverScopeRows } from '@/components/domain/DriverScopeRows';
import type { PickGroup } from '@/components/domain/unitPick';
import {
  CalendarDays,
  Hash,
  Hourglass,
  ListChecks,
  RotateCcwClock,
  Split,
  Tag,
  Timer,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { deleteItem, type MenuItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, PaneSection } from '@/components/ui/panel';
import { ActionRow, FieldRow, SectionRows } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { AlertActions } from './actions';
import { AddMenu } from './add-menu';
import { TriggerRows } from './condition';
import { conditionName, missingOf } from './draft';
import { MissingLine } from './missing';
import { type Draft, filterKindsOf, filterOf, filterText, holds } from './model';
import { type CameraUnit, FILTER_ICON, FILTER_NAME, type Open, PartPanel } from './parts';
import { DayRow, NumberRow, UnitsRow } from './rows';
import { TestPanel } from './test';
import { usePlaces } from './zone';

export type AlertPanelProps = Parameters<typeof AlertPanel>[0];

export function AlertPanel({
  edit,
  people,
  units,
  groups,
  eventTypes,
  mayWrite,
  busy,
  dirty,
  onChange,
  onClose,
  onSave,
  onDelete,
  items,
  mailConfigured,
  flat = false,
}: {
  edit: Draft;
  people: People['users'];
  units: CameraUnit[];
  groups: PickGroup[];
  eventTypes: string[];
  mayWrite: boolean;
  mailConfigured?: boolean;
  /** A write is in flight: Save waits for it, or a second click would make a second alert. */
  busy: boolean;
  dirty: boolean;
  onChange: (patch: Partial<Draft>) => void;
  onClose: () => void;
  onSave: () => void;
  onDelete: () => void;
  /** The ⋯ rows ahead of Delete. */
  items: MenuItem[];
  /** Flat inside the Settings window's pane rather than a side panel. */
  flat?: boolean;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const [dropping, setDropping] = useState(false);
  const [testing, setTesting] = useState(false);
  const places = usePlaces().names;
  const off = !mayWrite;
  const missing = missingOf(edit);
  const ready = missing === null;
  const { trigger, timing } = edit;
  const time = (patch: Partial<Draft['timing']>) => onChange({ timing: { ...timing, ...patch } });
  const footer = mayWrite ? (
    <div className="flex justify-end gap-2">
      <Button variant="ghost" onClick={onClose}>
        {m.common_button_cancel()}
      </Button>
      <Button
        variant="accent"
        disabled={busy || !ready || (!dirty && edit.id !== null)}
        onClick={onSave}
      >
        {m.common_button_save()}
      </Button>
    </div>
  ) : null;
  const need = <MissingLine flat={flat}>{missing}</MissingLine>;
  const name = (edit.id && edit.name.trim()) || m.settings_title_new_alert();

  if (testing)
    return (
      <TestPanel
        edit={edit}
        units={units}
        places={places}
        name={name}
        flat={flat}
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
        missing={need}
        mailConfigured={mailConfigured}
        flat={flat}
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
      title={name}
      foldable={false}
      expandable={false}
      onBack={flat ? onClose : undefined}
      onClose={onClose}
      flat={flat}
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
      <PaneSection>
        <SectionRows>
          <FieldRow
            icon={Tag}
            label={m.common_term_name()}
            placeholder={conditionName(edit, places)}
            value={edit.name}
            disabled={off}
            autoFocus={!edit.id}
            blank={!edit.id}
            onInput={(text) => onChange({ name: text })}
            onCommit={(next) => onChange({ name: next })}
          />
        </SectionRows>
      </PaneSection>
      <PaneSection title={m.settings_panel_alert_when()}>
        <SectionRows>
          <UnitsRow
            units={units}
            groups={groups}
            value={edit.units}
            onChange={(next) => onChange({ units: next })}
            disabled={off}
          />
          {mayWrite && ['speed', 'sensor'].includes(trigger.kind) ? (
            <DriverScopeRows
              scope={edit.units}
              onScope={(units) => onChange({ units: { ...edit.units, ...units } })}
            />
          ) : null}
        </SectionRows>
      </PaneSection>
      <PaneSection title={m.settings_panel_alert_if()}>
        <SectionRows>
          <TriggerRows
            trigger={trigger}
            edges={edit.edges}
            eventTypes={eventTypes}
            onTrigger={(next) =>
              onChange({
                trigger: next,
                units: ['speed', 'sensor'].includes(next.kind)
                  ? edit.units
                  : { unitIds: edit.units.unitIds, groupIds: edit.units.groupIds },
              })
            }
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
        </SectionRows>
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
        <SectionRows>
          {holds(trigger.kind) ? (
            <>
              <NumberRow
                icon={Timer}
                label={m.settings_field_longer_than()}
                value={timing.forAtLeastS}
                unit={m.common_term_seconds()}
                onChange={(n) => time({ forAtLeastS: Math.round(n ?? 0) })}
                disabled={off}
              />
              <NumberRow
                icon={Split}
                label={m.settings_field_ignore_breaks()}
                value={timing.ignoreUnderS}
                unit={m.common_term_seconds()}
                onChange={(n) => time({ ignoreUnderS: Math.round(n ?? 0) })}
                disabled={off}
              />
            </>
          ) : null}
          <NumberRow
            icon={Hourglass}
            label={m.settings_field_cooldown()}
            value={timing.cooldownMin}
            unit={m.common_term_minutes()}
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
        </SectionRows>
      </PaneSection>
      <AlertActions
        edit={edit}
        people={people}
        off={off}
        mayWrite={mayWrite}
        onChange={onChange}
        onOpen={(index: number) => setOpen({ list: 'actions', index })}
        onAdd={(action) => add('actions', action)}
      />
      {need}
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
