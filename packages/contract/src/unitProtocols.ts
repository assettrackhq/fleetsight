// What each protocol a unit can be added with asks for: the name an installer knows it by, what its
// device ID is called and looks like, and whether it carries a camera. Read by the console's form
// and by the server's parser, so both refuse the same IDs.
import { DEVICE_PROTOCOLS, type DeviceProtocol } from './ingest.js';

export const DEVICE_KINDS: Record<
  DeviceProtocol,
  { name: string; label: string; idLabel: string; idRule: string; camera: boolean }
> = {
  jt808: {
    name: 'JT/T 808',
    label: 'JT/T 808 camera (BSJ, Jimi, Streamax…)',
    idLabel: 'Terminal ID',
    idRule: '6 to 20 digits',
    camera: true,
  },
  teltonika: {
    name: 'Teltonika',
    label: 'Teltonika tracker',
    idLabel: 'IMEI',
    idRule: '15 digits',
    camera: false,
  },
};

/// Refused when a unit's protocol, or its device ID, may not be changed by this organisation.
export const UNITS_LOCKED = 'units_locked' as const;

const RULE: Record<DeviceProtocol, RegExp> = { jt808: /^\d{6,20}$/, teltonika: /^\d{15}$/ };

/**
 * The ID a unit is stored under, from what someone typed. Spaces and dashes are how IDs are printed
 * on labels, so they go. A JT/T 808 terminal ID loses its leading zeros: the gateway compares it
 * without them, and `0012345678` and `12345678` are the same camera.
 */
export function deviceIdOf(
  protocol: DeviceProtocol,
  raw: string,
): { ident: string } | { error: string } {
  const typed = raw.replace(/[\s-]/g, '');
  const kind = DEVICE_KINDS[protocol];
  if (!RULE[protocol].test(typed)) return { error: `${kind.idLabel} is ${kind.idRule}` };
  const ident = protocol === 'jt808' ? typed.replace(/^0+/, '') : typed;
  if (!ident) return { error: `${kind.idLabel} cannot be all zeros` };
  return { ident };
}

export const isDeviceProtocol = (value: unknown): value is DeviceProtocol =>
  DEVICE_PROTOCOLS.includes(value as DeviceProtocol);
