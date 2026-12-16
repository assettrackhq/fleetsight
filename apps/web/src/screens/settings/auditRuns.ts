// An agent's digest asks dozens of questions in a minute; on the page those read as one row that
// opens onto its questions, so a person's actions are not buried under them.

import type { AuditEntry } from '@/api';
import { MINUTE_MS } from '@/domain/time';

/** Reads by one key closer than this to the next one belong to the same run. */
const GAP_MS = 5 * MINUTE_MS;
/** Fewer reads in a row than this stay as they are. */
const SHORTEST = 3;

export type AuditRow = AuditEntry & {
  /** The reads this row stands for, newest first; set on a run's own row only. */
  run?: AuditEntry[];
  /** Set on a read shown under its open run. */
  inRun?: boolean;
};

const isRead = (e: AuditEntry) => e.actorKind === 'agent' && e.action.startsWith('agent.');

/**
 * The page's rows, newest first, with each run of reads by one key folded into one row, and the
 * runs named in `open` followed by their reads. A run cut by the page's edge folds on each page.
 */
export function foldRuns(entries: AuditEntry[], open: ReadonlySet<string>): AuditRow[] {
  const out: AuditRow[] = [];
  let i = 0;
  while (i < entries.length) {
    const first = entries[i] as AuditEntry;
    let j = i + 1;
    if (isRead(first))
      while (j < entries.length) {
        const prev = entries[j - 1] as AuditEntry;
        const next = entries[j] as AuditEntry;
        if (!isRead(next) || next.actor !== first.actor) break;
        if (Math.abs(Date.parse(prev.at) - Date.parse(next.at)) > GAP_MS) break;
        j++;
      }
    const run = entries.slice(i, j);
    if (run.length < SHORTEST) out.push(...run);
    else {
      const id = `run:${first.id}`;
      out.push({ ...first, id, target: null, detail: null, run });
      if (open.has(id)) out.push(...run.map((e) => ({ ...e, inRun: true })));
    }
    i = j;
  }
  return out;
}

/** The tools a run called, most used first. */
export function toolsOf(run: AuditEntry[]): string[] {
  const counts = new Map<string, number>();
  for (const e of run) {
    const tool = e.action.slice('agent.'.length);
    counts.set(tool, (counts.get(tool) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([tool]) => tool);
}
