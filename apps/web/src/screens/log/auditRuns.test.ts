import { expect, it } from 'vitest';
import type { AuditEntry } from '@/api';
import { foldRuns, toolsOf } from './auditRuns';

const row = (id: string, minute: number, actor: string, action: string): AuditEntry => ({
  id,
  at: new Date(Date.UTC(2026, 11, 10, 12, 60 - minute)).toISOString(),
  actor,
  actorKind: action.startsWith('agent.') ? 'agent' : 'person',
  action,
  target: null,
  detail: null,
});

const entries = [
  row('a', 0, 'Digest', 'agent.list_events'),
  row('b', 1, 'Digest', 'agent.get_event'),
  row('c', 2, 'Digest', 'agent.get_event'),
  row('d', 3, 'Kim', 'media.view'),
  row('e', 4, 'Digest', 'agent.list_units'),
  row('f', 5, 'Digest', 'agent.list_units'),
];

it('folds three or more reads by one key into one row, and leaves shorter runs', () => {
  expect(foldRuns(entries, new Set()).map((r) => [r.id, r.run?.length ?? 0])).toEqual([
    ['run:a', 3],
    ['d', 0],
    ['e', 0],
    ['f', 0],
  ]);
});

it('lists an open run under its row', () => {
  expect(foldRuns(entries, new Set(['run:a'])).map((r) => r.id)).toEqual([
    'run:a',
    'a',
    'b',
    'c',
    'd',
    'e',
    'f',
  ]);
});

it('breaks a run at a gap longer than five minutes', () => {
  const gapped = [...entries.slice(0, 2), row('g', 20, 'Digest', 'agent.get_event')];
  expect(foldRuns(gapped, new Set()).map((r) => r.id)).toEqual(['a', 'b', 'g']);
});

it('names the tools a run called, most used first', () => {
  expect(toolsOf(entries.slice(0, 3))).toEqual(['get_event', 'list_events']);
});
