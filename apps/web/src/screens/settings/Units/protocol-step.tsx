// The first step of adding a device: what kind it is, which decides what its ID is called, how it
// is checked and whether it has camera channels. And the line a unit shows when its device turned
// out to speak another protocol than it was added as.

import {
  DEVICE_KINDS,
  PROTOCOL_NAMES,
  UNIT_PROTOCOLS,
  type UnitProtocol,
} from '@fleetsight/contract';
import type { Unit } from '@/api';
import { Satellite, Video } from '@/components/icons';
import { ActionRow, RowGroup } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

export function ProtocolStep({ onPick }: { onPick: (protocol: UnitProtocol) => void }) {
  return (
    <RowGroup title={m.settings_field_device_type()}>
      {UNIT_PROTOCOLS.map((protocol) => (
        <ActionRow
          key={protocol}
          icon={DEVICE_KINDS[protocol].camera ? Video : Satellite}
          label={DEVICE_KINDS[protocol].label}
          value={DEVICE_KINDS[protocol].idLabel}
          onClick={() => onPick(protocol)}
        />
      ))}
    </RowGroup>
  );
}

export function protocolMismatch(unit: Pick<Unit, 'expectedProtocol' | 'protocol'>): string | null {
  const { expectedProtocol: added, protocol: heard } = unit;
  if (!added || !heard || added === heard) return null;
  return m.settings_text_protocol_mismatch({
    heard: PROTOCOL_NAMES[heard],
    added: PROTOCOL_NAMES[added],
  });
}
