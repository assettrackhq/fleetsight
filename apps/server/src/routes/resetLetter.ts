// The letter behind /forgot, sent after the answer has gone: nothing here may change what the caller sees.
import { makeReset } from '../access/reset.js';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { MINUTE_MS } from '../config/time.js';
import { personByEmail } from '../domain/people/index.js';
import { accountLetter, readSettings } from '../domain/settings/index.js';
import { sendMail } from '../infra/mail.js';
import { noteFailure, takeTurn, waitLeft } from '../infra/throttle.js';
import { asPerson } from './kit.js';

/// Counted on the address that was typed, known or not, so the count says nothing about the
/// account, and a flood of asks cannot keep replacing the token in somebody's inbox.
async function mayAskForLetter(email: string): Promise<boolean> {
  const key = `forgot:${email}`;
  const release = await takeTurn(key);
  if (!release) return false;
  try {
    if ((await waitLeft(key)) > 0) return false;
    await noteFailure(key);
    return true;
  } finally {
    await release();
  }
}

async function mailReset(email: string): Promise<void> {
  const found = await personByEmail(email);
  if (!found) return;
  await asPerson(found.id, async () => {
    const token = await makeReset(found.id, found.email);
    if (!token) return;
    const link = `${new URL(env.consoleUrl).origin}/reset/${token}`;
    const fleet = (await readSettings()).fleetName;
    const letter = await accountLetter({
      subject: `Set a new password for ${fleet}`,
      heading: 'Set a new password',
      blocks: [
        { text: `Somebody asked to set a new password for ${found.email} on ${fleet}.` },
        {
          text: `The link works once, for ${Math.round(limits.access.reset / MINUTE_MS)} minutes. If you did not ask, ignore this letter: your password stays as it is.`,
        },
      ],
      button: { label: 'Choose a new password', url: link },
    });
    await sendMail({ to: found.email, ...letter });
  });
}

export async function sendResetLetter(email: string): Promise<void> {
  if (email && (await mayAskForLetter(email))) await mailReset(email);
}
