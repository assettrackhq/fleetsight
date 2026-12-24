// What a unit's device is and the ID it reports under. Each saves on its own while the two fit; a
// type the ID does not fit asks for the new ID, because the server reads one against the other.

import { DEVICE_KINDS, deviceIdOf, UNIT_PROTOCOLS, type UnitProtocol } from '@routly/contract';
import { useState } from 'react';
import type { UnitPatch } from '@/api';
import { Fingerprint, Satellite } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input, Row } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { PickRow, TextRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

/** What an ID is refused for as this type, or null when it would be taken; a blank is no refusal. */
export function idRefusal(protocol: UnitProtocol, ident: string): string | null {
  if (!ident.trim()) return null;
  const read = deviceIdOf(protocol, ident);
  return 'error' in read ? read.error : null;
}

export function DeviceRows({
  kind,
  ident,
  onUpdate,
  onPick,
}: {
  /** Null for a device on a protocol no unit is added as. */
  kind: UnitProtocol | null;
  ident: string;
  onUpdate: (patch: UnitPatch) => unknown;
  onPick?: (patch: UnitPatch) => unknown;
}) {
  const pick = onPick ?? onUpdate;
  const [asking, setAsking] = useState<UnitProtocol | null>(null);
  return (
    <>
      <PickRow
        icon={Satellite}
        label={m.settings_field_device_type()}
        options={UNIT_PROTOCOLS.map((p) => ({ value: p, label: DEVICE_KINDS[p].label }))}
        value={kind ?? ''}
        onChange={(picked) => {
          const protocol = picked as UnitProtocol;
          if (idRefusal(protocol, ident)) setAsking(protocol);
          else pick({ protocol });
        }}
      />
      <TextRow
        icon={Fingerprint}
        label={kind ? DEVICE_KINDS[kind].idLabel : m.common_term_device_id()}
        value={ident}
        mono
        blank={false}
        validate={(next) => (kind ? idRefusal(kind, next) : null)}
        onChange={(next) => onUpdate({ ident: next })}
      />
      {asking ? (
        <DeviceTypeDialog
          protocol={asking}
          onClose={() => setAsking(null)}
          onSave={(patch) => {
            setAsking(null);
            pick(patch);
          }}
        />
      ) : null}
    </>
  );
}

export function DeviceTypeDialog({
  protocol,
  onClose,
  onSave,
}: {
  protocol: UnitProtocol;
  onClose: () => void;
  onSave: (patch: UnitPatch) => void;
}) {
  const [ident, setIdent] = useState('');
  const kind = DEVICE_KINDS[protocol];
  const refused = idRefusal(protocol, ident);
  const ready = ident.trim() !== '' && refused === null;
  const save = () => {
    if (ready) onSave({ protocol, ident });
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={m.settings_dialog_device_type_title({ type: kind.label })}
      hint={m.settings_dialog_device_type_hint()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="primary" disabled={!ready} onClick={save}>
            {m.common_button_save()}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Row label={kind.idLabel}>
          <Input
            autoFocus
            autoComplete="off"
            className="font-mono"
            placeholder={kind.idRule}
            value={ident}
            onChange={(e) => setIdent(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
            }}
          />
        </Row>
        <Problem error={refused} />
      </div>
    </Modal>
  );
}
