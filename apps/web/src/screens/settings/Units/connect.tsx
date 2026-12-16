// Where a device dials: the install's host and the port of each protocol asked for. Shown on a unit
// whose device has not been heard yet, and on the install's settings for every protocol.

import { DEVICE_KINDS, type DeviceProtocol } from '@fleetsight/contract';
import type { Settings } from '@/api';
import { Network, Plug } from '@/components/icons';
import { ValueRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

export function DialRows({
  camera,
  protocols,
}: {
  camera: Settings['camera'];
  protocols: readonly DeviceProtocol[];
}) {
  return (
    <>
      <ValueRow
        icon={Network}
        label={m.settings_field_host()}
        value={
          camera.host ? (
            <span className="font-mono text-label">{camera.host}</span>
          ) : (
            m.common_text_not_set()
          )
        }
        {...(camera.host ? { copy: camera.host } : {})}
      />
      {protocols.map((protocol) => (
        <ValueRow
          key={protocol}
          icon={Plug}
          label={
            protocols.length === 1
              ? m.settings_field_port()
              : m.settings_field_port_of({ protocol: DEVICE_KINDS[protocol].name })
          }
          value={<span className="font-mono text-label">{camera[protocol]}</span>}
          copy={String(camera[protocol])}
        />
      ))}
    </>
  );
}
