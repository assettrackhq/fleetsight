// Turns a request at /v1/mcp into rows of the request log. A key is dead when it is revoked, has no
// owner or has expired: whatever refused such a request, the row says which of the two.

import { isIP } from 'node:net';
import type { ApiResult } from '@routly/contract';
import type { Context } from 'hono';
import { keyState } from '../access/apikey.js';
import { limits } from '../config/limits.js';
import { MINUTE_MS } from '../config/time.js';
import { currentOrg, withOrg } from '../db/org.js';
import { type RequestRow, writeRequests } from '../domain/settings/index.js';
import { callerIp } from '../infra/audit.js';
import { countryOf } from '../infra/geoip.js';
import { failed } from '../infra/log.js';
import { SERVED } from '../mcp/handlers.js';
import { REFUSED_MARK, redact } from '../mcp/wire.js';
import { state } from '../ports/index.js';
import type { Vars } from './kit.js';

export interface Outcome {
  name: string;
  result: ApiResult;
  code: string | null;
}

const TEXT_MOST = 120;

/// Redacted after the deletion, so a key split by an invisible character is still found.
const clientText = (raw: string): string =>
  redact(raw.replace(/[^\x20-\x7e]/g, '')).slice(0, TEXT_MOST);

const CAPPED = new Set(['revoked', 'expired', 'rate_limited']);

/// Whose request this is, or null for a request that names no known key.
function whose(c: Context<Vars>) {
  const key = c.get('key');
  if (key) {
    const dead = keyState(key) === 'expired' ? ('expired' as const) : null;
    const { id: keyId, ownerUserId: ownerId } = key;
    return { keyId, ownerId, ownerName: c.get('keyOwner') ?? '', org: currentOrg(), dead };
  }
  const gone = c.get('deadKey');
  if (!gone) return null;
  const { id: keyId, ownerId, ownerName, org } = gone;
  return { keyId, ownerId, ownerName, org, dead: 'revoked' as const };
}

/// The name of a request refused as a whole, before or instead of its messages.
export const whole = (c: Context<Vars>): string => `${c.req.method} /v1/mcp`;

/**
 * Writes what came of a request. Never throws: a write the request made is already committed, and
 * answering "failed" would invite a second one.
 */
export async function logRequest(
  c: Context<Vars>,
  started: number,
  outcomes: Outcome[],
): Promise<void> {
  try {
    const who = whose(c);
    if (!who) return;
    const { dead, org, ...key } = who;
    const sent = callerIp(c);
    const ip = isIP(sent) ? sent : '';
    const shared = {
      ...key,
      ms: Math.round(performance.now() - started),
      ip,
      country: countryOf(ip),
      userAgent: clientText(c.req.header('user-agent') ?? ''),
    };
    const rows: RequestRow[] = [];
    for (const outcome of outcomes) {
      const code = dead && outcome.code !== 'rate_limited' ? dead : outcome.code;
      const result = dead ? 'refused' : outcome.result;
      if (code && CAPPED.has(code)) {
        const { count } = await state().count(`api-log:${key.keyId}`, MINUTE_MS);
        if (count > limits.api.refusedRows) continue;
      }
      rows.push({ ...shared, name: clientText(outcome.name), result, code });
    }
    await withOrg(org, () => writeRequests(rows));
  } catch (err) {
    failed('api request log', err);
  }
}

export const refusal = (name: string, code: string): Outcome => ({ name, result: 'refused', code });

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' ? (value as Json) : {};

function nameOfMessage(method: string, params: Json): string {
  if (method === 'tools/call') return typeof params.name === 'string' ? params.name : '';
  const uri = typeof params.uri === 'string' ? params.uri : '';
  const kind = /^routly:\/\/(unit|event)\//.exec(uri)?.[1];
  return kind ? `resource.${kind}` : 'resource';
}

function outcomeOf(method: string, name: string, answer: Json | undefined): Outcome {
  const threw = { name, result: 'error' as const, code: 'internal' };
  if (!answer) return threw;
  if (answer.error) {
    return object(answer.error).code === -32603 ? threw : refusal(name, 'bad_request');
  }
  const result = object(answer.result);
  const marked =
    method === 'resources/read'
      ? object(result._meta)[REFUSED_MARK]
      : result.isError
        ? object(result.structuredContent).code
        : undefined;
  if (marked === 'internal') return threw;
  if (typeof marked === 'string') return refusal(name, marked);
  if (!result.isError) return { name, result: 'ok', code: null };
  /// The transport's own refusal of a call carries text and no code.
  const served = SERVED.some((tool) => tool.name === name);
  return refusal(name, served ? 'invalid_arguments' : 'unknown_tool');
}

/**
 * The calls and reads among the messages of a request, each with what its answer said. Anything
 * else, a notification included, is not logged.
 */
export function outcomesOf(sent: unknown, answered: unknown): Outcome[] {
  const answers = [answered].flat().map(object);
  return [sent]
    .flat()
    .map(object)
    .flatMap((message) => {
      const { method, id } = message;
      if (method !== 'tools/call' && method !== 'resources/read') return [];
      if (typeof id !== 'string' && typeof id !== 'number') return [];
      const name = nameOfMessage(method, object(message.params));
      return [
        outcomeOf(
          method,
          name,
          answers.find((a) => a.id === id),
        ),
      ];
    });
}
