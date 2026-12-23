// Where passkeys work. A passkey is bound to one host name for good, so the name comes from
// FS_CONSOLE_URL and never from the request's Host.
import { isIP } from 'node:net';
import { env } from '../config/env.js';

export interface PasskeySite {
  origin: string;
  host: string;
}

/// Null where browsers make no passkey: plain http anywhere but this machine, and an IP address.
export function passkeySite(url = env.consoleUrl): PasskeySite | null {
  if (!URL.canParse(url)) return null;
  const { protocol, hostname: host, origin } = new URL(url);
  // An IPv6 host keeps its brackets.
  const named = !host.startsWith('[') && isIP(host) === 0;
  const local = protocol === 'http:' && host === 'localhost';
  return local || (protocol === 'https:' && named) ? { origin, host } : null;
}
