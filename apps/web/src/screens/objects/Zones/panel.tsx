// One zone beside its map: its name in the head, its shape first, then how it looks, the groups it
// is in and what it applies to, then who has been inside. Nothing is kept until Save. A polygon's
// area or hole is picked on the map or under Edit in the ⋯; adding a hole or another area, removing
// the picked one, clearing the shape and deletion are under the ⋯ too.

import { useState } from 'react';
import type { UnitGroup, ZoneGroup } from '@/api';
import {
  Boxes,
  Check,
  Circle,
  FileText,
  Layers,
  MapPin,
  Palette,
  Ruler,
  VehicleFront,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import type { MenuItem } from '@/components/ui/menu';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Panel, TitleInput } from '@/components/ui/panel';
import {
  ColourRow,
  FieldRow,
  MenuRow,
  NumberFieldRow,
  Options,
  PickManyRow,
  RowGroup,
  SegmentRow,
  ValueRow,
} from '@/components/ui/setting-rows';
import {
  addHole,
  addPart,
  type Draft,
  dropRing,
  emptyDraft,
  isUnfinished,
  ringAt,
  ringsOf,
  type ZoneKind,
} from '@/domain/geofence';
import { m } from '@/paraglide/messages.js';
import { kindName } from './look';
import { ZoneVisitRows } from './visits';

/** The zone as the editor holds it; `id` is null until it is saved. */
export type Edit = {
  id: string | null;
  name: string;
  colour: string;
  description: string;
  unitGroups: string[];
  zoneGroups: string[];
  draft: Draft;
};

const KINDS: ZoneKind[] = ['line', 'circle', 'polygon'];

/** Metres typed into a row: a finite number from 1, a decimal comma allowed; unreadable is none. */
const parsedMetres = (text: string) => {
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) && n >= 1 ? n : undefined;
};

/** A row under Edit for each area and hole, when there is more than one ring to pick from. */
function ringItems(draft: Draft, onPick: (draft: Draft) => void): MenuItem[] {
  const rings = ringsOf(draft);
  if (draft.kind !== 'polygon' || rings.length < 2) return [];
  const several = draft.parts.length > 1;
  return rings.map((at) => {
    const area = at.part + 1;
    const hole = at.hole === null ? null : at.hole + 1;
    const picked = at.part === draft.at.part && at.hole === draft.at.hole;
    return {
      group: m.common_button_edit(),
      label:
        hole === null
          ? several
            ? m.objects_menu_edit_area_n({ n: area })
            : m.objects_menu_edit_area()
          : several
            ? m.objects_menu_edit_hole_in({ n: hole, area })
            : m.objects_menu_edit_hole_n({ n: hole }),
      icon: picked ? <Check /> : <span aria-hidden className="size-4 shrink-0" />,
      onSelect: () => onPick({ ...draft, at }),
    };
  });
}

export function ZonePanel({
  edit,
  unitsInside,
  unitGroups,
  zoneGroups,
  mayWrite,
  busy,
  ready,
  dirty,
  onChange,
  onClose,
  onSave,
  onDelete,
}: {
  edit: Edit;
  unitsInside: number | null;
  unitGroups: UnitGroup[];
  zoneGroups: ZoneGroup[];
  mayWrite: boolean;
  /** A write is in flight: Save waits for it, or a second click would make a second zone. */
  busy: boolean;
  /** Named and drawn, so Save has something to send. */
  ready: boolean;
  /** Changed since it was opened or last saved. */
  dirty: boolean;
  onChange: (patch: Partial<Edit>) => void;
  onClose: () => void;
  onSave: () => void;
  onDelete: () => Promise<void>;
}) {
  const [dropping, setDropping] = useState(false);
  const { draft } = edit;
  const clear = (kind: ZoneKind) => onChange({ draft: emptyDraft(kind) });
  const drawn = ringAt(draft);
  const picked = draft.parts[draft.at.part];
  const inGroups = zoneGroups.filter((g) => edit.zoneGroups.includes(g.id)).map((g) => g.name);
  const picks = ringItems(draft, (next) => onChange({ draft: next }));
  const polygonItems =
    draft.kind === 'polygon'
      ? [
          {
            label: m.objects_menu_add_hole(),
            onSelect: () => onChange({ draft: addHole(draft) }),
            disabled: (picked?.points.length ?? 0) < 3,
          },
          {
            label: m.objects_menu_add_area(),
            onSelect: () => onChange({ draft: addPart(draft) }),
            disabled: draft.parts.some((p) => p.points.length < 3),
          },
          {
            label:
              draft.at.hole === null ? m.objects_menu_remove_area() : m.objects_menu_remove_hole(),
            onSelect: () => onChange({ draft: dropRing(draft) }),
            disabled: draft.at.hole === null && draft.parts.length === 1,
          },
        ]
      : [];

  return (
    <Panel
      title={
        mayWrite ? (
          <TitleInput
            value={edit.name}
            placeholder={m.objects_button_new_zone()}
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
      footer={
        mayWrite ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {m.common_button_cancel()}
            </Button>
            <Button variant="accent" disabled={busy || !ready || !dirty} onClick={onSave}>
              {m.common_button_save()}
            </Button>
          </div>
        ) : null
      }
      menu={
        mayWrite ? (
          <MoreMenu
            items={[
              ...picks,
              ...[
                ...polygonItems,
                {
                  label: m.objects_menu_clear_shape(),
                  onSelect: () => clear(draft.kind),
                  disabled: draft.parts.every((p) => p.points.length === 0),
                },
              ].map((item) => (picks.length ? { ...item, group: m.objects_panel_shape() } : item)),
              ...(edit.id ? [deleteItem(() => setDropping(true))] : []),
            ]}
          />
        ) : null
      }
    >
      <RowGroup title={m.objects_panel_shape()}>
        <SegmentRow
          icon={MapPin}
          label={m.common_term_type()}
          disabled={!mayWrite}
          value={draft.kind}
          onChange={clear}
          options={KINDS.map((kind) => ({ value: kind, label: kindName(kind) }))}
        />
        {draft.kind === 'circle' ? (
          <NumberFieldRow
            icon={Circle}
            label={m.objects_field_radius()}
            disabled={!mayWrite || drawn.length === 0}
            value={drawn.length ? draft.radiusM || null : null}
            parse={parsedMetres}
            unit={m.common_term_metres()}
            blank={false}
            onValue={(radiusM) => onChange({ draft: { ...draft, radiusM: radiusM ?? 0 } })}
          />
        ) : null}
        {draft.kind === 'line' ? (
          <NumberFieldRow
            icon={Ruler}
            label={m.objects_field_width()}
            disabled={!mayWrite}
            value={draft.widthM || null}
            parse={parsedMetres}
            unit={m.common_term_metres()}
            blank={false}
            onValue={(widthM) => onChange({ draft: { ...draft, widthM: widthM ?? 0 } })}
          />
        ) : null}
        {draft.kind === 'circle' ? null : (
          <ValueRow icon={Circle} label={m.objects_term_points()} value={drawn.length} />
        )}
        {isUnfinished(draft) ? (
          <p className="px-2 py-1.5 text-label text-muted-foreground">
            {m.objects_text_unfinished_ring()}
          </p>
        ) : null}
      </RowGroup>
      <RowGroup title={m.objects_panel_details()}>
        <ColourRow
          icon={Palette}
          label={m.common_term_colour()}
          value={edit.colour}
          fallback={edit.colour}
          disabled={!mayWrite}
          onChange={(colour) => colour && onChange({ colour })}
        />
        <MenuRow
          icon={Layers}
          label={m.objects_tab_zone_groups()}
          disabled={!mayWrite || zoneGroups.length === 0}
          value={inGroups.length === 0 ? m.common_badge_none() : inGroups.join(', ')}
        >
          {() => (
            <Options
              options={zoneGroups.map((g) => ({ value: g.id, label: g.name }))}
              on={(id) => edit.zoneGroups.includes(id)}
              onPick={(id) =>
                onChange({
                  zoneGroups: zoneGroups
                    .filter((g) => (g.id === id) !== edit.zoneGroups.includes(g.id))
                    .map((g) => g.id),
                })
              }
            />
          )}
        </MenuRow>
        <PickManyRow
          icon={Boxes}
          label={m.objects_field_applies_to()}
          disabled={!mayWrite}
          options={unitGroups.map((g) => ({ value: g.id, label: g.name }))}
          value={edit.unitGroups}
          onChange={(next) => onChange({ unitGroups: next })}
        />
        <FieldRow
          icon={FileText}
          label={m.common_table_description()}
          disabled={!mayWrite}
          value={edit.description}
          blank
          onInput={(description) => onChange({ description })}
          onCommit={(description) => onChange({ description })}
        />
        {unitsInside === null ? null : (
          <ValueRow icon={VehicleFront} label={m.objects_table_inside_now()} value={unitsInside} />
        )}
      </RowGroup>
      {edit.id ? <ZoneVisitRows zoneId={edit.id} /> : null}
      <Confirm
        open={dropping}
        onClose={() => setDropping(false)}
        onConfirm={() => {
          setDropping(false);
          void onDelete();
        }}
        title={m.common_dialog_delete_name({ name: edit.name })}
        body={m.objects_dialog_delete_zone_body()}
        verb={m.common_dialog_delete_confirm()}
        danger
        busy={busy}
      />
    </Panel>
  );
}
