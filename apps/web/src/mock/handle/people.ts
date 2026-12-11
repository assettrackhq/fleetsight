import type { Action, MintedInvite, Role } from '@/api';
import { audit, back, DAY, invites, keys, me, users } from '../fixtures';
import { page } from '../query';
import type { Body } from './index.js';

export function handlePeople(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  _seg: string[],
): unknown {
  if (root === 'users') {
    if (one === 'invites' && method === 'POST') {
      const token = `inv_${Math.random().toString(36).slice(2, 10)}`;
      const made: MintedInvite = {
        id: `i${invites.length + 1}`,
        email: String(body.email ?? ''),
        role: (body.role as Role) ?? 'operator',
        link: `${window.location.origin}/join/${token}`,
        invitedBy: me.name,
        createdAt: new Date().toISOString(),
        expiresAt: back(-7 * DAY),
        /// No relay behind the mock, so the console shows the hand-it-over path.
        delivered: false,
      };
      invites.push(made);
      return made;
    }
    // The server keeps only the token's hash, so a second link is a new link.
    if (one === 'invites' && two && method === 'POST') {
      const found = invites.find((inv) => inv.id === two);
      if (!found) return {};
      return {
        ...found,
        link: `${window.location.origin}/join/inv_${Math.random().toString(36).slice(2, 10)}`,
        delivered: false,
      };
    }
    if (one === 'invites' && two && method === 'DELETE') {
      const at = invites.findIndex((inv) => inv.id === two);
      if (at >= 0) invites.splice(at, 1);
      return { ok: true };
    }
    if (one === 'invites') return {};
    if (one && method === 'PATCH') {
      const user = users.find((u) => u.id === one);
      if (user && body.role) user.role = body.role as Role;
      return user ?? {};
    }
    if (one) return {};
    return { users, invites };
  }

  if (root === 'keys') {
    if (method === 'POST') {
      const made = {
        id: `k${keys.length + 1}`,
        name: String(body.name ?? 'Key'),
        role: (body.role as Role) ?? 'viewer',
        prefix: 'fsk_9d3f',
        createdBy: me.name,
        createdAt: new Date().toISOString(),
        actions: (Array.isArray(body.actions) ? body.actions : ['report.run']) as Action[],
        expiresAt: new Date(
          Date.now() + Number(body.expiresInDays ?? 90) * 86_400_000,
        ).toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      };
      keys.push(made);
      return { ...made, secret: 'fsk_9d3f8a2b7c41e60d59f3a8b2c7d14e05' };
    }
    if (one) {
      const key = keys.find((k) => k.id === one);
      if (key) key.revokedAt = new Date().toISOString();
      return key ?? {};
    }
    return { keys };
  }

  if (root === 'audit') {
    const q = (query.get('q') ?? '').toLowerCase();
    const actions = (query.get('action') ?? '').split(',').filter(Boolean);
    const actor = query.get('actor');
    const kind = query.get('kind');
    const targets = (query.get('target') ?? '').split(',').filter(Boolean);
    const from = query.get('from');
    const kept = audit.filter((entry) => {
      if (actions.length && !actions.some((a) => entry.action.startsWith(a))) return false;
      if (actor && entry.actor !== actor) return false;
      if (kind && entry.actorKind !== kind) return false;
      if (targets.length && !targets.includes(entry.target ?? '')) return false;
      if (from && entry.at.slice(0, 10) < from) return false;
      if (q && !`${entry.actor} ${entry.action} ${entry.target}`.toLowerCase().includes(q))
        return false;
      return true;
    });
    const sort = query.get('sort') as 'at' | 'actor' | 'action' | null;
    if (sort) {
      const sign = query.get('dir') === 'asc' ? 1 : -1;
      kept.sort((a, b) => sign * a[sort].localeCompare(b[sort]) || b.at.localeCompare(a.at));
    }
    return page(kept, query, 'entries');
  }

  return undefined;
}
