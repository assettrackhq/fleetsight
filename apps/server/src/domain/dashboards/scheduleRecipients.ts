// Recipient resolution for one schedule boundary. A retry preserves every provider-accepted
// recipient outcome and only retries people who were not accepted, never silently resending a
// recipient already marked sent. Every unsent recipient is resolved from current membership,
// so a removed, disabled or otherwise ineligible person's saved address is never contacted and
// is marked skipped in the run history.
import type { ReportRecipientOutcome } from '@routly/contract';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { user } from '../../db/schema.js';
import { isActiveConsoleRole } from './schedule.js';

type Member = { id: string; name: string; email: string; role: string };

const eligible = (person: Member): boolean =>
  isActiveConsoleRole(person.role) && z.email().safeParse(person.email).success;

export async function liveRecipients(ids: string[]): Promise<ReportRecipientOutcome[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: user.id, name: user.name, email: user.email, role: user.role })
    .from(user)
    .where(inArray(user.id, ids));
  const found = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id): ReportRecipientOutcome => {
    const person = found.get(id);
    if (!person)
      return {
        userId: id,
        name: 'Recipient no longer available',
        email: '',
        role: null,
        status: 'skipped',
        providerAttempted: false,
        error: 'This recipient is no longer an active organization member. No mail was sent.',
      };
    if (!eligible(person))
      return {
        userId: id,
        name: person.name,
        email: person.email,
        role: isActiveConsoleRole(person.role) ? person.role : null,
        status: 'skipped',
        providerAttempted: false,
        error: 'This recipient is not an eligible active console member. No mail was sent.',
      };
    return {
      userId: person.id,
      name: person.name,
      email: person.email,
      role: person.role,
      status: 'pending',
      providerAttempted: false,
    };
  });
}

/** Saved outcomes reconciled for an explicit retry: a provider-accepted recipient stays fixed and
 * is never contacted again; every unsent recipient is re-resolved from current membership. A
 * saved address is evidence only, never a reason to contact somebody who has since been removed,
 * disabled or made ineligible. The schedule's current recipient IDs select unsent recipients,
 * including additions, while a removed unsent recipient is kept as history with no mail. */
export async function retryRecipients(
  saved: ReportRecipientOutcome[],
  scheduledIds: string[],
): Promise<ReportRecipientOutcome[]> {
  if (saved.length === 0) return liveRecipients(scheduledIds);
  const selected = new Set(scheduledIds);
  const savedIds = new Set(saved.map((one) => one.userId));
  const addedIds = [...selected].filter((id) => !savedIds.has(id));
  const current = await liveRecipients([...savedIds, ...addedIds]);
  const byId = new Map(current.map((one) => [one.userId, one]));
  const reconciled = saved.map((outcome): ReportRecipientOutcome => {
    if (outcome.status === 'sent') return { ...outcome };
    const fresh = byId.get(outcome.userId);
    const providerAttempted = Boolean(outcome.providerAttempted || fresh?.providerAttempted);
    if (!selected.has(outcome.userId))
      return {
        ...(fresh ?? outcome),
        status: 'skipped',
        providerAttempted,
        error: 'This recipient was removed from the schedule. No mail was sent.',
        ...(outcome.outcome ? { outcome: outcome.outcome } : {}),
      };
    if (fresh?.status !== 'pending')
      return {
        ...(fresh ?? {
          ...outcome,
          status: 'skipped' as const,
          error: 'This recipient is no longer an active organization member. No mail was sent.',
        }),
        providerAttempted,
        ...(outcome.outcome ? { outcome: outcome.outcome } : {}),
      };
    return {
      ...fresh,
      providerAttempted,
      ...(outcome.outcome ? { outcome: outcome.outcome } : {}),
    };
  });
  return [
    ...reconciled,
    ...addedIds.flatMap((id) => {
      const fresh = byId.get(id);
      return fresh ? [{ ...fresh, providerAttempted: false }] : [];
    }),
  ];
}

export function failureSummary(outcomes: ReportRecipientOutcome[]): string {
  if (outcomes.length === 0)
    return 'This schedule has no explicit recipients. Set at least one active recipient before retrying.';
  if (outcomes.every((one) => one.status === 'skipped'))
    return 'No active eligible console recipient remains for this schedule. No mail was sent.';
  const reasons = [...new Set(outcomes.flatMap((one) => (one.error ? [one.error] : [])))].slice(
    0,
    3,
  );
  return `No recipient accepted the report. ${reasons.join(' ')}`.trim();
}

export function statusOfOutcomes(
  outcomes: ReportRecipientOutcome[],
): 'sent' | 'partial' | 'failed' {
  const sent = outcomes.filter((one) => one.status === 'sent').length;
  if (outcomes.length > 0 && sent === outcomes.length) return 'sent';
  return sent > 0 ? 'partial' : 'failed';
}
