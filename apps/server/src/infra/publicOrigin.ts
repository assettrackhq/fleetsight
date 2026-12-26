// Where a client outside reaches this install, for documents that have to name an absolute address.
// FS_PUBLIC_URL is the answer no request header can change, so a forged Host is never echoed. Without
// it the Host header is used only when it is a name a client could dial, with the scheme the proxy
// reports: X-Forwarded-Proto can pick http or https and cannot name a destination, while
// X-Forwarded-Host is never read.
import { env } from '../config/env.js';

/// Letters, digits, dots and dashes, with a port or an IPv6 address in brackets. Anything else is not
/// a name a client could dial anyway, so it is not worth repeating back.
export const HOST = /^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i;

/// Null when no name can be made from the request and the install has no configured origin: a caller
/// that would otherwise be handed a host it chose and this server did not check.
export function publicOrigin(
  headers: Headers,
  requestUrl: string,
  configured = env.publicOrigin,
): string | null {
  if (configured !== '') return configured;

  const asked = headers.get('host');
  let host: string;
  if (asked === null) {
    /// No Host header at all is not a forged host: the request URL carries the name the server was
    /// reached under, and it goes through the same check. A Host that was sent and does not fit is
    /// refused, never replaced with a value the caller did not send.
    try {
      host = new URL(requestUrl).host;
    } catch {
      return null;
    }
  } else {
    host = asked.trim();
  }
  if (!HOST.test(host)) return null;

  const forwarded = headers.get('x-forwarded-proto');
  let scheme = forwarded === 'https' || forwarded === 'http' ? forwarded : '';
  if (!scheme) {
    try {
      scheme = new URL(requestUrl).protocol.replace(/:$/, '');
    } catch {
      scheme = '';
    }
  }
  if (scheme !== 'http' && scheme !== 'https') scheme = 'https';

  return `${scheme}://${host.toLowerCase()}`;
}
