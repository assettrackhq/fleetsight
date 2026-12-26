// What a unit's sensor and a template's entry share in their panel: the name in the head, deletion
// under the ⋯, Add for one not made yet, and the sections. Each caller fills the formula slot.

import {
  type Channel,
  type SensorDef,
  type SensorPatch,
  type SensorType,
  TYPE_ICON,
} from '@routly/contract';
import { type ReactNode, useState } from 'react';
import { Tag } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { deleteItem, type MenuItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, PaneSection, TitleInput } from '@/components/ui/panel';
import { FieldRow, SectionRows, TextRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { renamed } from './panel-state';
import { IntervalsSection, LimitsSection } from './ranges';
import { isDigital, LogicSection, ReadsAsSection, type Shown, ValueSection } from './sections';

type Change = Omit<SensorPatch, 'formula'>;

/**
 * The draft of one not made yet, or the one kept, with its name as typed. A change to a kept one
 * is sent at once; `lens` is the channel a type changed to lens covered starts on.
 */
export function useSensorEdit<D extends Shown>(
  sensor: D,
  fresh: boolean,
  onPatch: (patch: Change) => Promise<boolean | string>,
  lens: number | null = 1,
) {
  const [draft, setDraft] = useState(sensor);
  const shown = fresh ? draft : sensor;
  const [name, setName] = useState(sensor.name);
  const change = (patch: Change) =>
    fresh ? setDraft((d) => ({ ...d, ...patch })) : onPatch(patch);
  const retype = (type: SensorType) => {
    if (type === shown.type) return;
    const channel = type === 'lensCovered' ? (shown.channel ?? lens) : null;
    // The server swaps what still holds the old type's defaults; a draft does the same here.
    if (!fresh) return void onPatch({ type, channel });
    setDraft((d) => ({
      ...d,
      type,
      channel,
      icon: d.icon === TYPE_ICON[d.type as SensorType] ? TYPE_ICON[type] : d.icon,
    }));
  };
  const keep = (typed: string) => {
    if (fresh) return;
    return renamed(typed, sensor.name, onPatch, setName);
  };
  const rename = () => {
    if (fresh) return;
    void keep(name);
  };
  return { draft, shown, name, setName, change, retype, rename, keep };
}

export function SensorShell({
  edit,
  saved,
  others,
  channels,
  camera = true,
  editable,
  formula,
  add,
  onClose,
  onBack,
  path,
  onDelete,
  items = [],
  flat = false,
  children,
}: {
  edit: ReturnType<typeof useSensorEdit>;
  /** The name kept, which Escape goes back to and deletion names. */
  saved: string;
  others: SensorDef[];
  channels: Channel[];
  camera?: boolean;
  editable: boolean;
  formula: ReactNode;
  /** Given for one not made yet: nothing is kept until Add. */
  add?: { ready: boolean; onAdd: () => void };
  onClose: () => void;
  onBack?: () => void;
  path?: { label: string; onSelect: () => void }[];
  /** Absent for one not made yet. */
  onDelete?: () => void;
  /** The ⋯ menu's rows ahead of Delete. */
  items?: MenuItem[];
  /** Flat inside the Settings window's pane rather than a side panel. */
  flat?: boolean;
  /** Under the sections: what it would read. */
  children?: ReactNode;
}) {
  const { shown, name, setName, change, retype, rename, keep } = edit;
  const [dropping, setDropping] = useState(false);
  const props = {
    sensor: shown,
    others,
    change,
    disabled: !editable,
    form: add !== undefined,
  };
  const menu = [...items, ...(editable && onDelete ? [deleteItem(() => setDropping(true))] : [])];
  const heading = editable ? name.trim() || (add ? m.unit_title_new_sensor() : saved) : saved;
  const nameField = flat ? (
    add !== undefined ? (
      <FieldRow
        icon={Tag}
        label={m.common_term_name()}
        placeholder={m.common_term_name()}
        value={editable ? name : saved}
        disabled={!editable}
        autoFocus={editable}
        blank
        onInput={editable ? setName : undefined}
        onCommit={(next) => {
          if (!editable) return false;
          setName(next);
          return true;
        }}
      />
    ) : (
      <TextRow
        icon={Tag}
        label={m.common_term_name()}
        placeholder={m.common_term_name()}
        value={editable ? name : saved}
        disabled={!editable}
        blank={false}
        onChange={(next) => (editable ? keep(next) : false)}
      />
    )
  ) : undefined;
  return (
    <Panel
      title={
        flat ? (
          heading
        ) : editable ? (
          <TitleInput
            value={name}
            placeholder={m.unit_title_new_sensor()}
            autoFocus={add !== undefined}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(saved);
            }}
          />
        ) : (
          saved
        )
      }
      onBack={onBack}
      path={path}
      expandable={!onBack}
      foldable={false}
      onClose={onClose}
      flat={flat}
      footer={
        add ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {m.common_button_cancel()}
            </Button>
            <Button variant="accent" disabled={!add.ready || !name.trim()} onClick={add.onAdd}>
              {m.common_button_add()}
            </Button>
          </div>
        ) : null
      }
      menu={menu.length ? <MoreMenu items={menu} /> : null}
    >
      {nameField ? (
        <PaneSection>
          <SectionRows>{nameField}</SectionRows>
        </PaneSection>
      ) : null}
      <ValueSection {...props} camera={camera} onRetype={retype} formula={formula} />
      {isDigital(shown.type) ? <ReadsAsSection {...props} /> : <IntervalsSection {...props} />}
      <LimitsSection {...props} />
      <LogicSection {...props} channels={channels} />
      {children}
      {onDelete ? (
        <Confirm
          open={dropping}
          onClose={() => setDropping(false)}
          onConfirm={() => {
            setDropping(false);
            onDelete();
          }}
          title={m.common_dialog_delete_name({ name: saved })}
          verb={m.common_dialog_delete_confirm()}
          danger
        />
      ) : null}
    </Panel>
  );
}
