// Alerts and their firings over the demo fleet. A body is checked against the contract's schema, as
// the server checks one; the demo keeps one speeding alert, as the server's demo does, so the
// Firings tab has rows to show.

import { type Alert, type AlertFiring, alertBody } from '@routly/contract';
import { back, events, HOUR, MIN, pick, units } from '../fixtures';
import type { Body } from './index.js';

const refuse = (error: string) =>
  new Response(JSON.stringify({ error }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });

const made = back(6 * 24 * HOUR);
const alerts: Alert[] = [
  {
    id: 'speeding',
    name: 'Speeding',
    enabled: true,
    level: 'high',
    units: { unitIds: [], groupIds: [] },
    trigger: { kind: 'speed', test: 'above', above: 90 },
    filters: [],
    timing: { forAtLeastS: 30, ignoreUnderS: 10, cooldownMin: 15, capPerDay: null },
    edges: ['start'],
    actions: [
      { kind: 'task', assignee: 'u2', note: '{unit} at {speed} near {address}' },
      { kind: 'popup', to: { userIds: [], roles: ['owner', 'operator'], groupPeople: false } },
    ],
    activeFrom: null,
    activeTo: null,
    lastFiredAt: back(40 * MIN),
    createdBy: 'u1',
    createdByName: 'Demo owner',
    createdAt: made,
    updatedAt: made,
  },
];

const STATUSES = ['fired', 'fired', 'fired', 'cooled', 'fired', 'late'] as const;
const firings: AlertFiring[] = Array.from({ length: 24 }, (_, i) => {
  const unit = pick(units, i);
  const status = STATUSES[i % STATUSES.length] ?? 'fired';
  const at = back(40 * MIN + i * 3 * HOUR);
  return {
    id: `f${i + 1}`,
    alertId: 'speeding',
    alertName: 'Speeding',
    unitId: unit.id,
    unitName: unit.name,
    at,
    edge: 'start',
    status,
    trigger: { maxSpeed: 92 + (i % 9) },
    actions:
      status === 'fired'
        ? [
            {
              index: 0,
              kind: 'task',
              status: 'done',
              tries: 1,
              result: { eventId: pick(events, i).event.id },
              error: null,
              updatedAt: at,
            },
            {
              index: 1,
              kind: 'popup',
              status: i % 7 === 2 ? 'failed' : 'done',
              tries: 1,
              result: null,
              error: i % 7 === 2 ? 'Nobody had the console open.' : null,
              updatedAt: at,
            },
          ]
        : status === 'late'
          ? [
              {
                index: 0,
                kind: 'video',
                status: 'waiting',
                tries: 0,
                result: null,
                error: null,
                updatedAt: at,
              },
            ]
          : [],
  };
});

function paged(list: AlertFiring[], query: URLSearchParams) {
  const pageSize = Number(query.get('pageSize')) || 100;
  const page = Math.max(1, Number(query.get('page')) || 1);
  return {
    firings: list.slice((page - 1) * pageSize, page * pageSize),
    total: list.length,
    page,
    pageSize,
  };
}

export function handleAlerts(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
): unknown {
  if (root === 'firings') return paged(firings, query);
  if (root !== 'alerts') return undefined;
  const sorted = () => alerts.sort((a, b) => a.name.localeCompare(b.name));
  const read = (id: string, was?: Alert): Alert | Response => {
    const parsed = alertBody.safeParse(body);
    if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? 'Not an alert.');
    const at = new Date().toISOString();
    const b = parsed.data;
    return {
      id,
      ...b,
      enabled: b.enabled ?? true,
      units: b.units ?? { unitIds: [], groupIds: [] },
      filters: b.filters ?? [],
      timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null, ...b.timing },
      edges: b.edges ?? ['start'],
      activeFrom: b.activeFrom ?? null,
      activeTo: b.activeTo ?? null,
      lastFiredAt: was?.lastFiredAt ?? null,
      createdBy: was?.createdBy ?? 'u1',
      createdByName: was?.createdByName ?? 'Demo owner',
      createdAt: was?.createdAt ?? at,
      updatedAt: at,
    };
  };
  if (!one && method === 'POST') {
    const alert = read(Date.now().toString(36));
    if (alert instanceof Response) return alert;
    alerts.push(alert);
    sorted();
    return alert;
  }
  if (!one) return { alerts: sorted() };
  const at = alerts.findIndex((a) => a.id === one);
  const found = alerts[at];
  if (!found) return undefined;
  if (two === 'firings')
    return paged(
      firings.filter((f) => f.alertId === one),
      query,
    );
  if (method === 'PUT') {
    const alert = read(one, found);
    if (alert instanceof Response) return alert;
    alerts[at] = alert;
    return alert;
  }
  if (method === 'DELETE') {
    alerts.splice(at, 1);
    for (const f of firings) if (f.alertId === one) f.alertId = null;
    return { ok: true };
  }
  return found;
}
