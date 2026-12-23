// Signing in with a passkey instead of an address and a password.
import { passkeySignIn as signInBody } from '@routly/contract';
import { Hono } from 'hono';
import { openWithPasskey, readPasskey, startPasskeySignIn } from '../access/passkeySignIn.js';
import { passkeySite } from '../access/passkeySite.js';
import { checkSecondStep } from '../access/twofactor.js';
import { limits } from '../config/limits.js';
import { withOrg } from '../db/org.js';
import { callerIp } from '../infra/audit.js';
import { clearFailures, noteFailure, roomWait } from '../infra/throttle.js';
import { bodyOf, oneTry, type Vars } from './kit.js';
import { letIn } from './me.js';
import { NO_PASSKEYS } from './ownPasskeys.js';

export const passkeySignIn = new Hono<Vars>();

/// One text for every refusal, so the answer does not say which passkeys exist.
const REFUSED = { error: 'that passkey does not sign in here' };

passkeySignIn.post('/start', async (c) => {
  const site = passkeySite();
  if (!site) return c.json(NO_PASSKEYS, 503);
  const wait = await roomWait(
    `passkey-start:${callerIp(c) || 'anon'}`,
    limits.access.passkeyStarts,
    limits.access.passkeyStartWindow,
  );
  if (wait > 0) {
    return c.json({ error: 'too many sign-ins started from here' }, 429, {
      'retry-after': String(wait),
    });
  }
  return c.json(await startPasskeySignIn(site));
});

passkeySignIn.post('/', async (c) => {
  const site = passkeySite();
  if (!site) return c.json(NO_PASSKEYS, 503);
  const body = signInBody.safeParse(await bodyOf(c));
  const proof = body.success ? await readPasskey(site, body.data.answer) : null;
  if (!proof) return c.json(REFUSED, 401);
  const { person } = proof;
  const code = body.data?.code ?? '';

  const open = async () => {
    const opened = await openWithPasskey(proof);
    return opened ? c.json(await letIn(c, person, opened)) : c.json(REFUSED, 401);
  };

  // Inside the person's organisation from here: a spent backup code is struck off their row.
  return withOrg(proof.org, () => {
    // Nothing in a verified passkey can be guessed, so the wait that wrong passwords earn does not
    // hold it back: a stranger's guesses must not keep the owner out.
    if (!person.totpSecret || proof.userVerified) return open();
    if (!code) return c.json({ twoFactor: true });
    // The same count as at password sign-in, or a passkey would be worth another run of guesses.
    const tries = `sign-in:${person.email}`;
    return oneTry(c, tries, async () => {
      if (!(await checkSecondStep(person, code))) {
        await noteFailure(tries);
        return c.json({ error: 'wrong code' }, 401);
      }
      await clearFailures(tries);
      return open();
    });
  });
});
