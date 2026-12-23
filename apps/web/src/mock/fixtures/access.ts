import { keyCeiling } from '@routly/contract/plain';
import type { ApiKey, ApiRequest, AuditEntry } from '@/api';

import { drivers } from './drivers.js';
import { events } from './events.js';
import { media } from './media.js';
import { users } from './people.js';
import { back, DAY, HOUR, MIN, pick } from './time.js';
import { unitGroups, units } from './units.js';

/// Each key is a person's own and answers its owner's role and ceiling; k3 is a fleet key from
/// before keys had owners, revoked when they gained them.
export const keys: ApiKey[] = [
  {
    id: 'k1',
    name: 'Nightly export',
    role: 'owner',
    prefix: 'fsk_7f21',
    ownerId: 'u1',
    ownerName: 'Alex Berg',
    createdBy: 'Alex Berg',
    createdAt: back(60 * DAY),
    actions: keyCeiling('owner'),
    expiresAt: null,
    lastUsedAt: back(9 * HOUR),
    revokedAt: null,
    ranges: ['203.0.113.0/24', '2001:db8::/32'],
    countries: ['NL'],
  },
  {
    id: 'k2',
    name: 'Claims assistant',
    role: 'operator',
    prefix: 'fsk_b0c4',
    ownerId: 'u2',
    ownerName: 'Sam Lind',
    createdBy: 'Sam Lind',
    createdAt: back(14 * DAY),
    actions: keyCeiling('operator'),
    expiresAt: null,
    lastUsedAt: back(40 * MIN),
    revokedAt: null,
    ranges: [],
    countries: [],
  },
  {
    id: 'k3',
    name: 'Old dashboard',
    role: 'viewer',
    prefix: 'fsk_11ae',
    ownerId: null,
    ownerName: null,
    createdBy: 'Alex Berg',
    createdAt: back(200 * DAY),
    actions: ['report.run'],
    expiresAt: back(110 * DAY),
    lastUsedAt: back(120 * DAY),
    revokedAt: back(100 * DAY),
    ranges: [],
    countries: [],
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

const API_CALLS: [string, ApiRequest['result'], string | null][] = [
  ['list_events', 'ok', null],
  ['list_units', 'ok', null],
  ['get_event', 'ok', null],
  ['get_unit', 'refused', 'not_found'],
  ['list_events', 'refused', 'invalid_arguments'],
  ['resource.unit', 'ok', null],
  ['read_sensors', 'error', 'internal'],
  ['POST /v1/mcp', 'refused', 'rate_limited'],
  ['list_units', 'ok', null],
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

/** What the demo fleet's keys asked for: mostly reads that worked, now and then a refusal. */
export const apiRequests: ApiRequest[] = Array.from({ length: 60 }, (_, i) => {
  const key = pick(keys, i % 7 === 3 ? 1 : 0);
  const [name, result, code] = pick(API_CALLS, i);
  return {
    id: `q${i + 1}`,
    at: back(i * 41 * MIN),
    keyId: key.id,
    keyName: key.name,
    ownerId: key.ownerId,
    ownerName: key.ownerName ?? '',
    name,
    result,
    code,
    ms: 12 + ((i * 37) % 180),
    ip: i % 7 === 3 ? '198.51.100.23' : '203.0.113.7',
    country: i % 7 === 3 ? null : 'NL',
    userAgent: i % 7 === 3 ? 'python-httpx/0.28' : 'routly-cli/0.2.2 (codex)',
  };
});

export const audit: AuditEntry[] = [...trail, ...digest].sort((a, b) => b.at.localeCompare(a.at));
