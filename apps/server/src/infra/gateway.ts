// The gateway's own HTTP API: the one place that knows its address, its token and how a refusal
// from it reads. The cameras dial the gateway; this install only sends it commands.
import type { CameraFault } from '@fleetsight-core/contract';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';

export const gatewayConfigured = (): boolean => env.gatewayUrl !== '';

/// The gateway holds its whole control API behind the token, its own liveness check included.
const gatewayAuth = (): Record<string, string> =>
  env.gatewayToken ? { authorization: `Bearer ${env.gatewayToken}` } : {};

/// A request about one device. Null when the gateway could not be reached at all, which callers
/// treat differently from a gateway that answered no.
export function askGateway(
  ident: string,
  path: string,
  body?: Record<string, unknown>,
  deadline = limits.gateway.deadline,
): Promise<Response | null> {
  const auth = gatewayAuth();
  return fetch(`${env.gatewayUrl}/v1/devices/${encodeURIComponent(ident)}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json', ...auth } : auth,
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(deadline),
  }).catch(() => null);
}

/// Whether the gateway answers its own liveness check; `off` on an install that has none.
export async function gatewayState(): Promise<'up' | 'down' | 'off'> {
  if (!gatewayConfigured()) return 'off';
  const answer = await fetch(`${env.gatewayUrl}/healthz`, {
    headers: gatewayAuth(),
    signal: AbortSignal.timeout(limits.gateway.healthDeadline),
  }).catch(() => null);
  return answer?.ok ? 'up' : 'down';
}

/// What the gateway said when it said no: the sentence a person reads, and a fault code when the
/// camera is the reason. Its 404 page or stack trace is quoted inside `error`, never forwarded,
/// because the console reads that field and nothing else.
export async function gatewayRefusal(
  answer: Response,
): Promise<{ error: string; fault?: CameraFault }> {
  const raw = (await answer.text().catch(() => '')).trim();
  // The gateway's own refusals are `{error, ident}`: the sentence is the part a person reads.
  let said = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (typeof parsed.error === 'string' && parsed.error) said = parsed.error;
  } catch {
    /* not JSON: quoted as it came */
  }
  const fault = faultOf(answer.status, said);
  if (fault === 'quiet') return { error: 'the camera is not answering', fault };
  const error = said.slice(0, limits.text.errorExcerpt) || `the gateway said ${answer.status}`;
  return fault ? { error, fault } : { error };
}

/**
 * The gateway speaks Go and this server speaks codes, so its wording is read here and nowhere else.
 * A 409, or a refusal that names a camera as not connected, is one that has not dialled in; Go's
 * timeout wording means the order went onto a link that has gone quiet.
 */
const faultOf = (status: number, said: string): CameraFault | null =>
  status === 409 || /not connected|offline/i.test(said)
    ? 'offline'
    : /deadline exceeded|i\/o timeout/i.test(said)
      ? 'quiet'
      : null;
