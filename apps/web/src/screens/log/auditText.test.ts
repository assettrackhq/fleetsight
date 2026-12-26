import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { AuditEntry } from '@/api';
import { exportAudit } from './auditExport';
import { actionLabel, KNOWN_ACTIONS, type Names, targetHref, targetLabel } from './auditText';

const get = vi.fn();
const save = vi.fn();
vi.mock('@/api', () => ({
  api: { get: (path: string) => get(path) },
  say: () => undefined,
  sayWhile: (_: string, run: (step: () => void) => unknown) => run(() => undefined),
}));
vi.mock('@/lib/csv', () => ({ toCsv: (lines: unknown[]) => lines, save: (l: unknown) => save(l) }));

const row = (action: string, target: string, detail: object = {}): AuditEntry => ({
  id: action,
  at: '2026-03-04 08:14:00',
  actor: 'Ann',
  actorKind: 'person',
  action,
  target,
  detail: JSON.stringify(detail),
});

const names: Names = { units: new Map([['u1', 'Truck 7']]), groups: new Map(), people: new Map() };
const units = new Map([['u1', 'u1']]);

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return sources(join(dir, e.name));
    return /(?<!\.test)\.ts$/.test(e.name) ? [readFileSync(join(dir, e.name), 'utf8')] : [];
  });

it('has words for every action the server writes to the audit', () => {
  const written = sources(join(__dirname, '../../../../server/src'))
    .join('\n')
    .matchAll(/(?:audited\(\s*\w+,\s*|action:\s*)'([a-z-]+(?:\.[a-z]+)+)'/g);
  // Permission names share the `action:` key with audit rows; these are never written.
  const permission = /\.(read|run|write|hold|record|control)$/;
  const known = new Set(KNOWN_ACTIONS.map((a) => a.value));
  const missing = [...written]
    .map((found) => found[1] ?? '')
    .filter((action) => !permission.test(action) && !known.has(action));
  expect([...new Set(missing)]).toEqual([]);
});

it('names a command row by its unit, not by the command', () => {
  expect(targetLabel(row('time.alert.dispatch', 'occ', {}), names)).toBe('Clock alerts occ');
});

it('links each row to the page its target lives on', () => {
  const href = (action: string, target: string, detail?: object) =>
    targetHref(row(action, target, detail), units);
  expect(href('media.event', 'e1')).toBe('/events/e1');
  expect(href('report.save', 'd1', { dashboard: 'added' })).toBe('/dashboards/d1');
  expect(href('report.save', 'r1', { name: 'Idle' })).toBe('/reports/r1');
  expect(href('report.save', 'r1', { report: 'deleted' })).toBeNull();
  expect(href('agent.list_unit_events', 'u1')).toBe('/units/u1');
  expect(href('driver-groups.restore', 'dg1')).toBe('/objects/drivers/groups?group=dg1');
});

it('keeps paging an export when the server caps the page below what was asked', async () => {
  const entry = row('keys.mint', 'k1');
  get.mockImplementation(async () => ({ entries: [entry, entry], total: 4, pageSize: 2 }));
  await exportAudit(new URLSearchParams(), names);
  expect(save.mock.calls[0]?.[0]).toHaveLength(5);
});

it('names driver-group audit actions and targets', () => {
  expect(actionLabel('driver-groups.create')).toBe('Driver group created');
  expect(actionLabel('driver-groups.update')).toBe('Driver group changed');
  expect(actionLabel('driver-groups.delete')).toBe('Driver group deleted');
  expect(actionLabel('driver-groups.restore')).toBe('Driver group restored');
  expect(targetLabel(row('driver-groups.update', 'abcdefg'), names)).toBe('Driver groups abcdefg');
  expect(targetLabel(row('driver-groups.update', 'abcdefghi'), names)).toBe(
    'Driver groups abcdef…',
  );
});

it('names direct and group display-text audits and links their targets', () => {
  expect(actionLabel('drivers.message')).toBe('Driver display text requested');
  expect(actionLabel('driver-groups.message')).toBe('Driver group display text requested');
  expect(targetLabel(row('drivers.message', 'driver1'), names)).toBe('Driver driver1');
  expect(targetLabel(row('driver-groups.message', 'group1'), names)).toBe('Driver groups group1');
  expect(targetHref(row('drivers.message', 'driver1'), units)).toBe('/objects/drivers');
  expect(targetHref(row('driver-groups.message', 'group1'), units)).toBe(
    '/objects/drivers/groups?group=group1',
  );
});

it('has words for clock configurations, snapshots, retries and outcomes', () => {
  expect(actionLabel('time.alert.create')).toBe('Clock alert created');
  expect(actionLabel('time.alert.replace')).toBe('Clock alert changed');
  expect(actionLabel('time.alert.retry')).toBe('Clock delivery retried');
  expect(actionLabel('time.alert.dispatch')).toBe('Clock delivery recorded');
});

it('has words for saved-report schedule executions', () => {
  expect(actionLabel('report.schedule.retry')).toBe('Report delivery retried');
  expect(actionLabel('report.schedule.run')).toBe('Report delivery recorded');
  expect(actionLabel('report.schedule.zone')).toBe('Report schedule wall clock rebased');
});

it('has words for a passkey added and removed', () => {
  expect(actionLabel('users.passkey.add')).toBe('Passkey added');
  expect(actionLabel('users.passkey.remove')).toBe('Passkey removed');
});

it('has words for sign-in, sign-out, preference changes and email change requests', () => {
  expect(actionLabel('auth.sign-in')).toBe('Signed in');
  expect(actionLabel('auth.sign-out')).toBe('Signed out');
  expect(actionLabel('users.appearance')).toBe('Appearance changed');
  expect(actionLabel('users.measurement')).toBe('Measurement changed');
  expect(actionLabel('users.notifying')).toBe('Notifications changed');
  expect(actionLabel('users.email.request')).toBe('Sign-in email change requested');
});
