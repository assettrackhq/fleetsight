// A unit not registered yet, beside the list as any other: first what kind of device it is, then the
// rows that kind needs, its ID checked as the server will check it, then Add.

import { DEVICE_KINDS, deviceIdOf, type UnitProtocol } from '@fleetsight/contract';
import { Fingerprint, Tag, VehicleFront as Truck, Video } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { RowGroup, SegmentRow, TextRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { ProtocolStep } from './protocol-step';

export type Draft = {
  name: string;
  plate: string;
  ident: string;
  cameraChannels: number | null;
  /// Unpicked while the first step is up.
  protocol?: UnitProtocol;
};

const CHANNELS = [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }));

/// What the typed ID is refused for, or null when it would be taken; nothing typed is no refusal.
const idRefusal = ({ protocol, ident }: Draft): string | null => {
  if (!protocol || !ident.trim()) return null;
  const read = deviceIdOf(protocol, ident);
  return 'error' in read ? read.error : null;
};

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
  const kind = draft.protocol ? DEVICE_KINDS[draft.protocol] : null;
  const refused = idRefusal(draft);
  return (
    <Panel
      title={m.settings_button_new_unit()}
      foldable={false}
      onClose={() => {
        // A unit on its way is made whatever the panel does.
        if (!busy) onClose();
      }}
      footer={
        <div className="flex justify-end gap-2">
          {kind ? (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => onDraft({ ...draft, protocol: undefined })}
            >
              {m.common_button_back()}
            </Button>
          ) : null}
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          {kind ? (
            <Button
              variant="accent"
              disabled={busy || !draft.name || !draft.ident.trim() || refused !== null}
              onClick={onAdd}
            >
              {m.common_button_add()}
            </Button>
          ) : null}
        </div>
      }
    >
      {!draft.protocol || !kind ? (
        <ProtocolStep
          onPick={(protocol) =>
            onDraft({
              ...draft,
              protocol,
              cameraChannels: DEVICE_KINDS[protocol].camera ? (draft.cameraChannels ?? 2) : null,
            })
          }
        />
      ) : (
        <>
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
          <RowGroup title={kind.label}>
            <TextRow
              icon={Fingerprint}
              label={kind.idLabel}
              value={draft.ident}
              placeholder={kind.idRule}
              mono
              onChange={(ident) => onDraft({ ...draft, ident })}
            />
            {kind.camera ? (
              <SegmentRow
                icon={Video}
                label={m.common_term_channels()}
                options={CHANNELS}
                value={String(draft.cameraChannels ?? 2)}
                onChange={(n) => onDraft({ ...draft, cameraChannels: Number(n) })}
              />
            ) : null}
          </RowGroup>
          <Problem error={refused} />
        </>
      )}
    </Panel>
  );
}
