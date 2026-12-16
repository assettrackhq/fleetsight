// A unit not registered yet, beside the list as any other: the rows it needs, then Add.

import { Fingerprint, Tag, VehicleFront as Truck, Video } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { RowGroup, SegmentRow, TextRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

export type Draft = { name: string; plate: string; ident: string; cameraChannels: number | null };

const CHANNELS = [
  { value: 'none', label: m.settings_select_no_camera() },
  ...[1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })),
];

export function NewUnitPanel({
  draft,
  onDraft,
  busy,
  onAdd,
  onClose,
}: {
  draft: Draft;
  onDraft: (draft: Draft) => void;
  busy: boolean;
  onAdd: () => void;
  onClose: () => void;
}) {
  return (
    <Panel
      title={m.settings_button_new_unit()}
      foldable={false}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy || !draft.name || !draft.ident} onClick={onAdd}>
            {m.common_button_add()}
          </Button>
        </div>
      }
    >
      <RowGroup title={m.common_term_unit()}>
        <TextRow
          icon={Truck}
          label={m.common_term_name()}
          value={draft.name}
          placeholder={m.settings_field_unit_name_placeholder()}
          onChange={(name) => onDraft({ ...draft, name })}
        />
        <TextRow
          icon={Tag}
          label={m.common_term_plate()}
          value={draft.plate}
          placeholder={m.settings_field_plate_placeholder()}
          onChange={(plate) => onDraft({ ...draft, plate })}
        />
      </RowGroup>
      <RowGroup title={m.common_term_camera()}>
        <TextRow
          icon={Fingerprint}
          label={m.common_term_device_id()}
          value={draft.ident}
          mono
          onChange={(ident) => onDraft({ ...draft, ident })}
        />
        <SegmentRow
          icon={Video}
          label={m.common_term_channels()}
          options={CHANNELS}
          value={draft.cameraChannels === null ? 'none' : String(draft.cameraChannels)}
          onChange={(n) => onDraft({ ...draft, cameraChannels: n === 'none' ? null : Number(n) })}
        />
      </RowGroup>
    </Panel>
  );
}
