// The gateway's own HTTP API: the one place that knows its address, its token and how a refusal
// from it reads. The cameras dial the gateway; this install only sends it commands.
import type { CameraFault } from '@routly/contract';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';

export const gatewayConfigured = (): boolean => env.gatewayUrl !== '';

/// The gateway holds its whole control API behind the token, its own liveness check included.
const gatewayAuth = (): Record<string, string> =>
  env.gatewayToken ? { authorization: `Bearer ${env.gatewayToken}` } : {};

/// A request about one device. Null when the gateway could not be reached at all, which callers
/// treat differently from a gateway that answered no.
export const askGateway = (...request: Parameters<typeof send>): Promise<Response | null> =>
  send(...request).catch(() => null);

function send(
  ident: string,
  path: string,
  body?: Record<string, unknown>,
  deadline = limits.gateway.deadline,
): Promise<Response> {
  const auth = gatewayAuth();
  return fetch(`${env.gatewayUrl}/v1/devices/${encodeURIComponent(ident)}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json', ...auth } : auth,
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(deadline),
  });
}

/// The failures that say no connection was made, so nothing can have gone out.
const UNREACHED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/// A command for a device. Null only when the gateway could not be reached: after a timeout or a
/// broken connection the device may have the command, so that reads as the gateway's `no_answer`.
export const askCommand = (
  ident: string,
  body: Record<string, unknown>,
): Promise<Response | null> =>
  send(ident, '/command', body).catch((error: { cause?: { code?: string } }) =>
    UNREACHED.has(error.cause?.code ?? '')
      ? null
      : Response.json({ error: 'no answer', code: 'no_answer' }, { status: 504 }),
  );

/// Whether the gateway answers its own liveness check; `off` on an install that has none.
export async function gatewayState(): Promise<'up' | 'down' | 'off'> {
  if (!gatewayConfigured()) return 'off';
  const answer = await fetch(`${env.gatewayUrl}/healthz`, {
    headers: gatewayAuth(),
    signal: AbortSignal.timeout(limits.gateway.healthDeadline),
  }).catch(() => null);
  return answer?.ok ? 'up' : 'down';
}

/// Why the gateway said no. The list is the gateway's, in
/// `gateway/internal/api/testdata/error-codes.json`, and `gateway.test.ts` holds this copy to it.
export const GATEWAY_CODES = [
  'invalid',
  'unauthorized',
  'not_connected',
  'no_answer',
  'refused',
  'unsupported',
  'busy',
  'not_found',
  'unavailable',
  'failed',
] as const;
export type GatewayCode = (typeof GATEWAY_CODES)[number];

/// Codes that sending the same request again will not change. A refusal with no code is not
/// the gateway's own (a proxy's page): its status says it, a 4xx being as final as `invalid`
/// except the two that mean later, a timeout and a rate limit.
const FINAL: ReadonlySet<GatewayCode> = new Set([
  'invalid',
  'refused',
  'unsupported',
  'unavailable',
]);
export const isFinal = (code: GatewayCode | undefined, status: number): boolean =>
  code === undefined
    ? status >= 400 && status < 500 && status !== 408 && status !== 429
    : FINAL.has(code);

export type GatewayRefusal = { error: string; code?: GatewayCode; fault?: CameraFault };

const codeOf = (value: unknown): GatewayCode | undefined =>
  GATEWAY_CODES.find((code) => code === value);

/// The camera's part in a refusal, in the console's words: one that has not dialled in, or one
/// that took the order onto a link that went quiet.
const FAULTS: Partial<Record<GatewayCode, CameraFault>> = {
  not_connected: 'offline',
  no_answer: 'quiet',
};

/// What the gateway said when it said no: the sentence a person reads, the code callers branch
/// on, and the camera's fault when there is one. A body that is not the gateway's own refusal
/// (a proxy's page, a stack trace) has no code and is quoted inside `error`, never forwarded,
/// because the console reads that field and nothing else.
export async function gatewayRefusal(answer: Response): Promise<GatewayRefusal> {
  const raw = (await answer.text().catch(() => '')).trim();
  let said = raw;
  let code: GatewayCode | undefined;
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; code?: unknown };
    if (typeof parsed.error === 'string' && parsed.error) said = parsed.error;
    code = codeOf(parsed.code);
  } catch {
    /* not JSON: quoted as it came */
  }
  const fault = code && FAULTS[code];
  const error =
    fault === 'quiet'
      ? 'the camera is not answering'
      : said.slice(0, limits.text.errorExcerpt) || `the gateway said ${answer.status}`;
  return { error, ...(code ? { code } : {}), ...(fault ? { fault } : {}) };
}

/// What came of one command sent through `/command`. `offline` covers both a unit that has not
/// dialled in and a gateway that could not be reached: the command waits and no attempt is spent.
/// `refused` is the device or the gateway saying no, which sending again will not change.
export type CommandOutcome =
  | { kind: 'answered'; text: string | null; rttMs: number | null }
  | { kind: 'offline' }
  | { kind: 'refused'; error: string | null }
  | { kind: 'retry'; error: string | null };

/// A display command needs named terminal evidence, never a successful transport boolean alone.
export async function driverMessageOutcome(answer: Response | null): Promise<CommandOutcome> {
  if (answer?.ok) {
    const said = (await answer
      .clone()
      .json()
      .catch(() => null)) as {
      terminalResponse?: unknown;
      driverAction?: unknown;
    } | null;
    if (said?.terminalResponse !== 'answered' || said.driverAction !== 'not_reported')
      return { kind: 'refused', error: 'gateway: missing terminal-response evidence' };
  }
  return commandOutcome(answer);
}

/// `/command` answers the device's `{text, rttMs}` with 200; a refusal is read by its code.
export async function commandOutcome(answer: Response | null): Promise<CommandOutcome> {
  if (answer === null) return { kind: 'offline' };
  if (!answer.ok) {
    const refusal = await gatewayRefusal(answer);
    if (refusal.code === 'not_connected') return { kind: 'offline' };
    return {
      kind: isFinal(refusal.code, answer.status) ? 'refused' : 'retry',
      error: refusal.error,
    };
  }
  const said = ((await answer.json().catch(() => null)) ?? {}) as {
    text?: unknown;
    rttMs?: unknown;
  };
  // Every answer of the gateway carries one of the two; a 200 without them, a proxy's page, is not
  // the device having answered.
  if (typeof said.text !== 'string' && typeof said.rttMs !== 'number')
    return { kind: 'refused', error: 'gateway: missing device answer' };
  return {
    kind: 'answered',
    text: typeof said.text === 'string' ? said.text : null,
    rttMs: typeof said.rttMs === 'number' ? said.rttMs : null,
  };
}
