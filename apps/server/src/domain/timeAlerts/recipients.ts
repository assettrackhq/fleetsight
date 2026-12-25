import { type TimeAlertBody, type TimeRefusal, timeAlertBody } from '@routly/contract';
import { asc, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../../db/client.js';
import { db } from '../../db/client.js';
import { user } from '../../db/schema.js';
import { mailConfigured } from '../../infra/mail.js';
import { bad, type Refusal } from './bad.js';

export async function draftOf(input: unknown): Promise<TimeAlertBody | Refusal> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return bad('recipientIds', 'Choose at least one active console recipient.');
  }
  const ids = (input as { recipientIds?: unknown }).recipientIds;
  if (!Array.isArray(ids) || ids.length === 0) {
    return bad('recipientIds', 'Choose at least one active console recipient.');
  }
  if (ids.some((one) => typeof one !== 'string' || !one) || new Set(ids).size !== ids.length) {
    return bad('recipientIds', 'Choose each active console user only once.');
  }
  const parsed = timeAlertBody.strict().safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue?.path[0] ?? '');
    if (field in timeAlertBody.shape)
      return bad(
        field as NonNullable<TimeRefusal['field']>,
        `${field}: ${issue?.message ?? 'is required'}`,
      );
    return {
      error:
        'Only the fixed weekday clock, recipients and letter belong in a clock alert; unit and evaluation fields are not supported.',
      status: 400,
    };
  }
  const checked = await recipientsFor(parsed.data.recipientIds);
  if ('error' in checked) return checked;
  if (!mailConfigured())
    return bad(
      'mail',
      'Organization mail is not configured. Set the relay and sender settings in Settings first.',
    );
  return parsed.data;
}

/** Explicitly scoped by the caller's current org as well as protected by row-level security. */
export async function recipientsFor(ids: string[], tx: Db | Tx = db) {
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select({ id: user.id, name: user.name, email: user.email, role: user.role })
          .from(user)
          .where(inArray(user.id, ids))
          .orderBy(asc(user.id));
  if (rows.length !== ids.length) {
    return bad(
      'recipientIds',
      'Every recipient must be an active console user in this organization.',
    );
  }
  if (rows.some((one) => one.role.startsWith('uiGuest_'))) {
    return bad(
      'recipientIds',
      'Guest UI users cannot receive organization mail; choose console users.',
    );
  }
  for (const one of rows) {
    if (!z.email().safeParse(one.email).success) {
      return bad(
        'recipientIds',
        `${one.name || 'A recipient'} has no valid email address. Choose a recipient with an email address.`,
      );
    }
  }
  return { users: rows };
}
