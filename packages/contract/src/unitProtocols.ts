// What each protocol a unit can be added with asks for: the name an installer knows it by, what its
// device ID is called and looks like, whether it carries a camera and whether it sends an alarm
// word. Read by the console's form and by the server's parser, so both refuse the same IDs.
import type { DeviceProtocol } from './ingest.js';

/// Every protocol the gateway speaks, by the name an installer knows it by.
export const PROTOCOL_NAMES: Record<DeviceProtocol, string> = {
  jt808: 'JT/T 808',
  teltonika: 'Teltonika',
  howen: 'Howen',
  n9m: 'Streamax N9M',
};

/// What a unit can be added as. Howen's listener is off unless an install turns it on, and the
/// server does not know its port to show, so it is not offered yet.
export const UNIT_PROTOCOLS = ['jt808', 'teltonika', 'n9m'] as const;
export type UnitProtocol = (typeof UNIT_PROTOCOLS)[number];

export const DEVICE_KINDS: Record<
  UnitProtocol,
  {
    name: string;
    label: string;
    idLabel: string;
    idRule: string;
    camera: boolean;
    alarms: boolean;
  }
> = {
  jt808: {
    name: 'JT/T 808',
    label: 'JT/T 808 camera (BSJ, Jimi, Streamax…)',
    idLabel: 'Terminal ID',
    idRule: '6 to 20 digits',
    camera: true,
    alarms: true,
  },
  teltonika: {
    name: 'Teltonika',
    label: 'Teltonika tracker',
    idLabel: 'IMEI',
    idRule: '15 digits',
    camera: false,
    alarms: false,
  },
  n9m: {
    name: 'Streamax N9M',
    label: 'Streamax N9M camera (AD Plus…)',
    idLabel: 'Device ID (DSNO)',
    idRule: '10 letters or digits',
    camera: true,
    alarms: true,
  },
};

/// Refused when a unit's protocol, or its device ID, may not be changed by this organisation.
export const UNITS_LOCKED = 'units_locked' as const;

const RULE: Record<UnitProtocol, RegExp> = {
  jt808: /^\d{6,20}$/,
  teltonika: /^\d{15}$/,
  n9m: /^[0-9A-Z]{10}$/,
};

/**
 * The ID a unit is stored under, from what someone typed. Spaces and dashes are how IDs are printed
 * on labels, so they go. A JT/T 808 terminal ID loses its leading zeros: the gateway compares it
 * without them, and `0012345678` and `12345678` are the same camera. A Streamax N9M DSNO is
 * uppercased and keeps its leading zeros: `00d204c553` is `00D204C553`.
 */
export function deviceIdOf(
  protocol: DeviceProtocol,
  raw: string,
): { ident: string } | { error: string } {
  if (!isDeviceProtocol(protocol)) {
    // A device number a protocol defines no form for is kept as the device sends it.
    const ident = raw.trim();
    return ident ? { ident } : { error: `${PROTOCOL_NAMES[protocol]} device number is empty` };
  }
  const typed = raw.replace(/[\s-]/g, '');
  const read = protocol === 'n9m' ? typed.toUpperCase() : typed;
  const kind = DEVICE_KINDS[protocol];
  if (!RULE[protocol].test(read)) return { error: `${kind.idLabel} is ${kind.idRule}` };
  const ident = protocol === 'jt808' ? read.replace(/^0+/, '') : read;
  if (!ident) return { error: `${kind.idLabel} cannot be all zeros` };
  return { ident };
}

/**
 * The ID a unit is stored under when its protocol is not known: digits of JT/T 808 length are read
 * as JT/T 808, except 15 digits, which may be an IMEI; ten characters with a letter are read as
 * an N9M serial; the rest is kept as trimmed. A Howen number in either form has to be set
 * afterwards by changing the unit's ID, which keeps the text as typed while the unit has no
 * protocol.
 */
export function deviceIdOfUnknownProtocol(raw: string): { ident: string } | { error: string } {
  const typed = raw.trim();
  if (RULE.jt808.test(typed) && typed.length !== 15) return deviceIdOf('jt808', typed);
  if (RULE.n9m.test(typed.toUpperCase()) && /[A-Za-z]/.test(typed)) return deviceIdOf('n9m', typed);
  return { ident: typed };
}

/// Whether a unit's messages can carry alarms: a protocol not yet known might, Howen sends none.
export const hasAlarms = (protocol: DeviceProtocol | null): boolean =>
  protocol === null || (isDeviceProtocol(protocol) && DEVICE_KINDS[protocol].alarms);

/// Whether a unit can be added as this protocol.
export const isDeviceProtocol = (value: unknown): value is UnitProtocol =>
  UNIT_PROTOCOLS.includes(value as UnitProtocol);
