import type { ApiKey, AuditEntry } from '@/api';

import { drivers } from './drivers.js';
import { events } from './events.js';
import { media } from './media.js';
import { users } from './people.js';
import { ahead, back, DAY, HOUR, MIN, pick } from './time.js';
import { unitGroups, units } from './units.js';

export const keys: ApiKey[] = [
  {
    id: 'k1',
    name: 'Nightly export',
    role: 'viewer',
    prefix: 'fsk_7f21',
    createdBy: 'Alex Berg',
    createdAt: back(60 * DAY),
    actions: ['report.run'],
    expiresAt: ahead(30 * DAY),
    lastUsedAt: back(9 * HOUR),
    revokedAt: null,
  },
  {
    id: 'k2',
    name: 'Claims assistant',
    role: 'operator',
    prefix: 'fsk_b0c4',
    createdBy: 'Alex Berg',
    createdAt: back(14 * DAY),
    actions: ['card.write', 'sd.request', 'media.share', 'report.run'],
    expiresAt: ahead(76 * DAY),
    lastUsedAt: back(40 * MIN),
    revokedAt: null,
  },
  {
    id: 'k3',
    name: 'Old dashboard',
    role: 'viewer',
    prefix: 'fsk_11ae',
    createdBy: 'Alex Berg',
    createdAt: back(200 * DAY),
    actions: ['report.run'],
    expiresAt: back(110 * DAY),
    lastUsedAt: back(120 * DAY),
    revokedAt: back(100 * DAY),
  },
];

/** Actions the server writes, each with the kind of id it records as the target. */
const AUDIT_ROWS: [string, (i: number) => string | null][] = [
  ['media.download', (i) => pick(media, i).id],
  ['card.write', (i) => pick(events, i).event.id],
  ['sd.request', (i) => pick(units, i).id],
  ['media.share', (i) => pick(media, i).id],
  ['settings.write', () => 'settings'],
  ['unit-groups.update', (i) => pick(unitGroups, i).id],
  ['users.password', (i) => pick(users, i).id],
  ['media.delete', (i) => pick(media, i).id],
  ['share.refused', () => null],
  ['keys.mint', (i) => pick(keys, i).id],
  ['media.view', (i) => pick(media, i).id],
  ['card.open', (i) => pick(events, i).event.id],
  ['drivers.update', (i) => pick(drivers, i).id],
];

/** What an agent's key reads: the tool it called and what it asked about. */
const AGENT_ROWS: [string, (i: number) => string | null][] = [
  ['agent.list_events', (i) => pick(units, i).id],
  ['agent.list_units', () => null],
  ['agent.get_event', (i) => pick(events, i).event.id],
];

/** A digest's burst: one key asking about one event after another inside a few minutes. */
const digest: AuditEntry[] = Array.from({ length: 8 }, (_, k) => {
  const [action, target] = pick(AGENT_ROWS, k);
  return {
    id: `d${k + 1}`,
    at: back((20 + k) * MIN),
    actor: pick(keys, 0).name,
    actorKind: 'agent',
    action,
    target: target(k),
    detail: null,
  };
});

const trail: AuditEntry[] = Array.from({ length: 140 }, (_, i) => {
  const agent = i % 4 === 1;
  const [action, target] = agent ? pick(AGENT_ROWS, i) : pick(AUDIT_ROWS, i * 3);
  return {
    id: `a${i + 1}`,
    at: back(i * 97 * MIN),
    actor: agent ? pick(keys, i).name : pick(users, i).name,
    actorKind: agent ? 'agent' : 'person',
    action,
    target: target(i),
    detail: i % 4 === 0 ? 'from 81.224.44.12' : null,
  };
});

export const audit: AuditEntry[] = [...trail, ...digest].sort((a, b) => b.at.localeCompare(a.at));
