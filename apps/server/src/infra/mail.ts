// The one place that knows the relay's address and how a letter is handed over. Nothing here
// throws: a relay that is down must not fail the write that wanted to announce itself.
import { and, eq, isNotNull } from 'drizzle-orm';
import { createTransport, type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { db } from '../db/client.js';
import { acrossOrgs, currentOrg } from '../db/org.js';
import { organization } from '../db/schema.js';
import { state } from '../ports/index.js';
import { failed } from './log.js';

export const mailConfigured = (): boolean => env.smtpUrl !== '' && env.mailFrom !== '';

let relay: Transporter | null = null;

/// Built on the first letter, not at import, so a process that never sends one opens no socket
/// and a test may set the environment before anything reads it.
function transport(): Transporter {
  if (!relay) {
    relay = createTransport({
      url: env.smtpUrl,
      connectionTimeout: limits.mail.deadline,
      greetingTimeout: limits.mail.deadline,
      socketTimeout: limits.mail.deadline,
    });
  }
  return relay;
}

export interface Letter {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
}

/**
 * Whether this address may be written to now. A fleet carding alarms faster than a person reads
 * them must not spend the relay's reputation, and the letter past the bucket says nothing the
 * ones before it did not.
 */
async function room(address: string): Promise<boolean> {
  const held = await state().count(`mail:${address}`, limits.mail.perAddressWindow);
  return held.count <= limits.mail.perAddress;
}

/// Asked for each letter, not once by its sender: a sweep has many letters and an organisation can be
/// deleted between two of them.
async function organizationDeleted(): Promise<boolean> {
  const org = currentOrg();
  const gone = await acrossOrgs(() =>
    db
      .select({ id: organization.id })
      .from(organization)
      .where(and(eq(organization.id, org), isNotNull(organization.deletedAt))),
  );
  return gone.length > 0;
}

export type MailDeliveryOutcome = { sent: boolean; detail: string | undefined; attempted: boolean };

/** Provider outcome for the clock delivery log; the older boolean API below is unchanged. */
export async function sendMailDetailed(letter: Letter): Promise<MailDeliveryOutcome> {
  if (!mailConfigured())
    return {
      sent: false,
      attempted: false,
      detail: 'Mail is not configured. Set the relay and sender settings.',
    };
  let attempted = false;
  try {
    if (await organizationDeleted())
      return {
        sent: false,
        attempted: false,
        detail: 'The organization is deleted. Retry after it is restored.',
      };
    const all = Array.isArray(letter.to) ? letter.to : [letter.to];
    const open = await Promise.all(all.map(room));
    const to = all.filter((_, i) => open[i]);
    if (to.length === 0)
      return {
        sent: false,
        attempted: false,
        detail:
          'The existing mail rate limit suppressed this delivery. Retry after the limit window.',
      };
    const { subject, text, html } = letter;
    attempted = true;
    await transport().sendMail({
      from: env.mailFrom,
      to,
      subject,
      text,
      ...(html === undefined ? {} : { html }),
    });
    return { sent: true, attempted: true, detail: undefined };
  } catch (err) {
    failed('mail failed', err, { subject: letter.subject });
    return {
      sent: false,
      attempted,
      detail: attempted
        ? 'The mail provider refused delivery. Retry this recipient.'
        : 'The delivery failed before the mail provider was asked. Retry this recipient.',
    };
  }
}

/**
 * False when mail is off, the organisation is deleted or the relay would not take the letter, and
 * the caller carries on: both callers here have a second way of saying the same thing. The reason
 * is logged and never answered to a stranger, because a relay's refusal names its own host and its
 * own account.
 */
export async function sendMail(letter: Letter): Promise<boolean> {
  const result = await sendMailDetailed(letter);
  return result.sent;
}
