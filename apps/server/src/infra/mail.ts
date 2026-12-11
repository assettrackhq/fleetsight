// The one place that knows the relay's address and how a letter is handed over. Nothing here
// throws: a relay that is down must not fail the write that wanted to announce itself.
import { createTransport, type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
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

/// The relay's address under the install's display name. A name with a quote or a line break in it
/// would split the header, so those are dropped rather than escaped.
function fromOf(name: string | undefined): string | { name: string; address: string } {
  const clean = name?.replace(/["\r\n<>]/g, '').trim();
  if (!clean) return env.mailFrom;
  const address = /<([^>]+)>/.exec(env.mailFrom)?.[1] ?? env.mailFrom;
  return { name: clean, address };
}

export interface Letter {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  /// The display name the letter says it is from, on the relay's own address.
  fromName?: string;
  replyTo?: string;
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

/**
 * False when mail is off or the relay would not take the letter, and the caller carries on: both
 * callers here have a second way of saying the same thing. The reason is logged and never answered
 * to a stranger, because a relay's refusal names its own host and its own account.
 */
export async function sendMail(letter: Letter): Promise<boolean> {
  if (!mailConfigured()) return false;
  const all = Array.isArray(letter.to) ? letter.to : [letter.to];
  const open = await Promise.all(all.map(room));
  const to = all.filter((_, i) => open[i]);
  if (to.length === 0) return false;
  try {
    const { fromName, ...rest } = letter;
    await transport().sendMail({ ...rest, from: fromOf(fromName), to });
    return true;
  } catch (err) {
    failed('mail failed', err, { subject: letter.subject });
    return false;
  }
}
