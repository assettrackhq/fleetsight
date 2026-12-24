// What a `device_fault` event says is wrong: the one list the gateway's decoders, the alert
// condition, the letters and the console's names are held to. A fault travels as `detail.reason`,
// under the raw name its protocol gives the parameter. A reason the list lacks still lands and is
// shown as sent. `scripts/openapi.ts` writes the names to fixtures/device-faults.json for the
// gateway's test.

export interface DeviceFaultEntry {
  fault: string;
  /** What a letter calls it. */
  name: string;
}

export const DEVICE_FAULT_CATALOG = [
  { fault: 'video.loss.alarm', name: 'Video loss' },
  { fault: 'video.blind.alarm', name: 'Camera covered' },
  { fault: 'storage.media.malfunction', name: 'Storage malfunction' },
  { fault: 'gnss.antenna.disconnected.alarm', name: 'GNSS antenna disconnected' },
  { fault: 'gnss.failure.alarm', name: 'GNSS failure' },
  { fault: 'low.voltage.alarm', name: 'Low voltage' },
  { fault: 'shutdown.alarm', name: 'Illegal power-off' },
  { fault: 'jamming', name: 'Jamming' },
] as const satisfies readonly DeviceFaultEntry[];

export type DeviceFault = (typeof DEVICE_FAULT_CATALOG)[number]['fault'];

export const DEVICE_FAULTS = DEVICE_FAULT_CATALOG.map((e) => e.fault) as [
  DeviceFault,
  ...DeviceFault[],
];

const NAMES: Record<string, string> = Object.fromEntries(
  DEVICE_FAULT_CATALOG.map((e) => [e.fault, e.name]),
);

/** The fault an event of this type carries, as sent; null for another type or when it names none. */
export function faultOf(type: string, detail: unknown): string | null {
  if (type !== 'device_fault' || typeof detail !== 'object' || detail === null) return null;
  const { reason } = detail as { reason?: unknown };
  return typeof reason === 'string' && reason !== '' ? reason : null;
}

/** A fault's name in a letter: the catalog's, or the reason as sent. */
export const faultName = (fault: string): string => NAMES[fault] ?? fault;
