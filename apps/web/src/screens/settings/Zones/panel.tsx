// One zone beside its map, as a unit group is edited: its name in the head, its shape first, then
// how it looks and what it applies to; clearing the shape and deletion under the ⋯.

import { useState } from 'react';
import type { UnitGroup } from '@/api';
import { Boxes, Circle, FileText, MapPin, Palette, VehicleFront } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, TitleInput } from '@/components/ui/panel';
import { PickManyRow, RowGroup, SegmentRow, TextRow, ValueRow } from '@/components/ui/setting-rows';
import type { Draft, ZoneKind } from '@/domain/geofence';
import { m } from '@/paraglide/messages.js';
import { ColourRow } from '../Brand/rows';

/** The zone as the editor holds it; `id` is null until it is added. */
export type Edit = {
  id: string | null;
  name: string;
  colour: string;
  description: string;
  groups: string[];
  draft: Draft;
};

export function ZonePanel({
  edit,
  unitsInside,
  groups,
  mayWrite,
  busy,
  ready,
  onChange,
  onClose,
  onAdd,
  onDelete,
}: {
  edit: Edit;
  unitsInside: number | null;
  groups: UnitGroup[];
  mayWrite: boolean;
  /** A write is in flight: Add waits for it, or a second click would make a second zone. */
  busy: boolean;
  /** Named and drawn, so Add has something to send. */
  ready: boolean;
  onChange: (patch: Partial<Edit>) => void;
  onClose: () => void;
  /** Given for a zone not added yet: nothing is kept until Add. */
  onAdd?: () => void;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(edit.name);
  const [dropping, setDropping] = useState(false);
  const { draft } = edit;
  const clear = (kind: ZoneKind) => onChange({ draft: { kind, points: [], radiusM: 0 } });
  const rename = () => {
    const next = name.trim();
    if (!onAdd && !next) return setName(edit.name);
    if (next !== edit.name) onChange({ name: next });
  };

  return (
    <Panel
      title={
        mayWrite ? (
          <TitleInput
            value={name}
            placeholder={m.settings_button_new_zone()}
            autoFocus={Boolean(onAdd)}
            onChange={(e) => {
              setName(e.currentTarget.value);
              if (onAdd) onChange({ name: e.currentTarget.value });
            }}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(edit.name);
            }}
          />
        ) : (
          edit.name
        )
      }
      foldable={false}
      expandable={false}
      onClose={onClose}
      footer={
        onAdd ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {m.common_button_cancel()}
            </Button>
            <Button variant="accent" disabled={busy || !ready} onClick={onAdd}>
              {m.common_button_add()}
            </Button>
          </div>
        ) : null
      }
      menu={
        mayWrite ? (
          <MoreMenu
            items={[
              {
                label: m.settings_button_clear_shape(),
                onSelect: () => clear(draft.kind),
                disabled: draft.points.length === 0,
              },
              ...(onAdd ? [] : [deleteItem(() => setDropping(true))]),
            ]}
          />
        ) : null
      }
    >
      <RowGroup title={m.settings_panel_zone_shape()}>
        <SegmentRow
          icon={MapPin}
          label={m.common_term_type()}
          disabled={!mayWrite}
          value={draft.kind}
          onChange={clear}
          options={[
            { value: 'circle', label: m.settings_term_circle() },
            { value: 'polygon', label: m.settings_term_polygon() },
          ]}
        />
        {draft.kind === 'circle' ? (
          <TextRow
            icon={Circle}
            label={m.settings_field_zone_radius()}
            disabled={!mayWrite || draft.points.length === 0}
            value={draft.points.length ? String(draft.radiusM) : ''}
            onChange={(text) => {
              const radiusM = Number(text);
              if (radiusM > 0) onChange({ draft: { ...draft, radiusM } });
            }}
          />
        ) : (
          <ValueRow icon={Circle} label={m.settings_term_points()} value={draft.points.length} />
        )}
      </RowGroup>
      <RowGroup title={m.settings_panel_zone_details()}>
        <ColourRow
          icon={Palette}
          label={m.settings_term_color()}
          value={edit.colour}
          fallback={edit.colour}
          disabled={!mayWrite}
          onChange={(colour) => colour && onChange({ colour })}
        />
        <TextRow
          icon={FileText}
          label={m.settings_table_description()}
          disabled={!mayWrite}
          value={edit.description}
          onChange={(description) => onChange({ description })}
        />
      </RowGroup>
      <RowGroup title={m.settings_panel_zone_applies()}>
        <PickManyRow
          icon={Boxes}
          label={m.settings_field_unit_groups()}
          disabled={!mayWrite}
          options={groups.map((g) => ({ value: g.id, label: g.name }))}
          value={edit.groups}
          onChange={(next) => onChange({ groups: next })}
        />
        {unitsInside === null ? null : (
          <ValueRow icon={VehicleFront} label={m.settings_table_inside_now()} value={unitsInside} />
        )}
      </RowGroup>
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        onConfirm={() => void onDelete()}
        title={m.common_dialog_delete_name({ name: edit.name })}
        verb={m.common_dialog_delete_confirm()}
        danger
      />
    </Panel>
  );
}
