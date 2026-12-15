// What a tested alert's starts and ends would have come to, judged in memory by the rules
// `writeFirings` applies to real ones, from an empty start: no firing before the window counts.
import type { AlertEdge, TestFiring as WireFiring } from '@fleetsight-core/contract';
import { DAY_MS, MINUTE_MS } from '../../config/time.js';
import { localAt } from '../../reports/day.js';
import type { Draft } from './validate.js';

/// A start or an end the alert's trigger made, with what it measured; an end knows when its
/// episode `began` where it carries a duration.
export type Candidate = {
  at: Date;
  edge: AlertEdge;
  trigger: Record<string, unknown>;
  began?: Date;
};

/// `late` never applies: a test reads history, which is all past.
export type TestFiring = Omit<WireFiring, 'at'> & { at: Date };

const inside = (draft: Pick<Draft, 'activeFrom' | 'activeTo'>, at: Date) =>
  (!draft.activeFrom || at >= draft.activeFrom) && (!draft.activeTo || at < draft.activeTo);

/**
 * Each candidate as `statusOf` would judge it, oldest first, a start before an end at the same
 * moment. Edges the alert does not act on go, and so does an episode that began outside its dates;
 * an end goes when the alert acts on starts and its start is not in the list. Then `cooled` inside
 * the cooldown of the last fired one of the same edge, `fired` without a cap, an end as its start
 * went, and `capped` once the local day holds as many fired episodes as the alert allows; for an
 * inside zone trigger each of those counts the candidate's own zone only.
 */
export function judge(
  found: Candidate[],
  draft: Pick<Draft, 'edges' | 'timing' | 'activeFrom' | 'activeTo'>,
  zone: string,
): TestFiring[] {
  const order = (a: Candidate, b: Candidate) =>
    a.at.getTime() - b.at.getTime() || (a.edge === b.edge ? 0 : a.edge === 'start' ? -1 : 1);
  const counted: AlertEdge = draft.edges.includes('start') ? 'start' : 'end';
  const { cooldownMin, capPerDay } = draft.timing;
  const dayOf = (at: Date) =>
    Math.floor((at.getTime() + localAt(at.getTime(), zone).offset) / DAY_MS);
  const out: TestFiring[] = [];
  /// Keyed by zone too: an inside zone trigger cools and caps each zone's episodes on their own.
  const lastFired = new Map<string, number>();
  const firedOn = new Map<string, number>();
  for (const c of [...found].sort(order)) {
    if (!draft.edges.includes(c.edge)) continue;
    if (draft.activeTo && c.at >= draft.activeTo) continue;
    let start: TestFiring | undefined;
    if (c.edge === 'start' || counted === 'end') {
      if (!inside(draft, c.edge === 'start' ? c.at : (c.began ?? c.at))) continue;
    } else {
      start = out.findLast(
        (f) =>
          f.edge === 'start' &&
          f.at <= c.at &&
          (!c.began || f.at >= c.began) &&
          f.trigger.zoneId === c.trigger.zoneId,
      );
      if (!start) continue;
    }
    const zoneId = typeof c.trigger.zoneId === 'string' ? c.trigger.zoneId : '';
    const edgeKey = `${c.edge}:${zoneId}`;
    const dayKey = `${dayOf(c.at)}:${zoneId}`;
    const last = lastFired.get(edgeKey);
    let status: TestFiring['status'];
    if (cooldownMin > 0 && last !== undefined && last > c.at.getTime() - cooldownMin * MINUTE_MS)
      status = 'cooled';
    else if (capPerDay === null) status = 'fired';
    else if (start) status = start.status === 'capped' ? 'capped' : 'fired';
    else status = (firedOn.get(dayKey) ?? 0) >= capPerDay ? 'capped' : 'fired';
    if (status === 'fired') {
      lastFired.set(edgeKey, c.at.getTime());
      if (c.edge === counted) firedOn.set(dayKey, (firedOn.get(dayKey) ?? 0) + 1);
    }
    out.push({ at: c.at, edge: c.edge, status, trigger: c.trigger });
  }
  return out;
}
