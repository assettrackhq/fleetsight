import { actionsOf, KEY_ACTIONS, keyMay, keyState, needsRole } from '../access/apikey.js';
import { type Action, can } from '../access/rbac.js';
import type { ApiKey } from '../db/schema.js';
import type { Actor } from '../domain/core/index.js';
import { writeAudit } from '../infra/audit.js';
import { type Answer, fail } from './wire.js';

/// Whoever is calling. A key today; a person at a terminal through `fleetsight mcp` later, which is
/// why the handler is handed a caller rather than reading a request it will not have.
export interface Caller {
  key: ApiKey | null;
  /// Set when a token arrived but named no live key, which is a different mistake from sending none.
  unresolved?: 'revoked' | 'unknown' | null;
  /// What the call came through, as the client named itself: `claude-code/2.1`, `fleetsight-cli/0.2.2
  /// (codex)`. Said by the caller and not proven, so it goes in the audit beside the key, never
  /// instead of it.
  client?: string;
}

/// A client's own words arrive in a header or a handshake: one printable line, cut to a length an
/// audit row can carry.
const CLIENT_MOST = 120;

export function clientName(raw: string | undefined | null): string | undefined {
  const line = (raw ?? '')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
    .slice(0, CLIENT_MOST);
  return line || undefined;
}

/**
 * Who a key is, as the audit log and the domain both need it. A key has no user row behind it, so
 * the id stays null and the name says what it was: an audit line reading "Nightly digest (key)" is
 * the one thing somebody looking at a changed card actually wants to know.
 */
export const actorOf = (caller: Caller): Actor => ({
  id: null,
  name: caller.key ? `${caller.key.name} (key)` : 'mcp',
});

/// The key's own name, as the audit page lists it next to the people. Text a person reads elsewhere
/// (a comment, a saved report) says "(key)" instead, because there it stands alone.
const agentName = (caller: Caller): string => caller.key?.name ?? 'mcp';

/// An audit row naming the key rather than the token: a tool call is a deed like any other.
export async function audited(
  caller: Caller,
  action: string,
  target: string,
  detail: Record<string, unknown>,
) {
  await writeAudit({
    actorId: null,
    actorName: agentName(caller),
    actorKind: 'agent',
    action,
    target,
    detail: {
      ...detail,
      ...(caller.key ? { keyId: caller.key.id } : {}),
      ...(caller.key?.ownerUserId ? { owner: caller.key.ownerUserId } : {}),
      ...(caller.client ? { client: caller.client } : {}),
    },
  });
}

/**
 * The scope check, run before every tool and no later. A tool whose action is null is a read every
 * role may do — but a key is still needed, because the endpoint is only reachable with one.
 */
export function guard(action: Action | null, caller: Caller): Answer | null {
  const key = caller.key;
  if (!key && caller.unresolved === 'revoked') return revoked();
  if (!key && caller.unresolved === 'unknown') {
    return fail(
      'unknown_key',
      'this key is not known here',
      'Check the token was copied whole, and that it was minted on this install. Make one in the console under Account → API keys.',
    );
  }
  if (!key) {
    return fail(
      'no_key',
      'this endpoint needs an API key',
      'Send it as `Authorization: Bearer fsk_…`. Make one in the console under Account → API keys.',
    );
  }
  const state = keyState(key);
  if (state === 'revoked') return revoked();
  if (state === 'expired') {
    return fail(
      'expired',
      `this key expired on ${key.expiresAt?.toISOString().slice(0, 10)}`,
      'Make a new one under Account → API keys. Retrying with this one will not work.',
    );
  }
  if (action && !keyMay(key, action)) {
    return fail('not_allowed', `this key may not ${action}`, whyNot(key, action));
  }
  return null;
}

const revoked = () =>
  fail('not_allowed', 'this key is revoked', 'Make a new one under Account → API keys.');

/// Which of the three questions said no, because an agent that is told only "not allowed" retries.
function whyNot(key: ApiKey, action: Action): string {
  if (!KEY_ACTIONS.includes(action)) {
    return `No key may ${action}, whatever its role: it is reserved for a person signed in to the console.`;
  }
  if (!can(key.role, action)) {
    return `Its owner's role is ${key.role}; ${action} wants ${needsRole(action)}. A key acts with its owner's role, so a person with that role has to make the key; retrying will not help.`;
  }
  return `Its role allows ${action} but the key was not given it. It carries ${actionsOf(key).join(', ') || 'nothing'}. Mint a key that includes ${action}.`;
}
