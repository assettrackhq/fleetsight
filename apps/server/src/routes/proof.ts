// What a signed-in person types to prove the account is theirs, before a call that changes how it is
// signed in to.
import { spendAuthenticatorCode } from '../access/twofactor.js';
import { checkPassword } from '../auth/password.js';
import type { User } from '../db/schema.js';
import { textOf } from './kit.js';

/// Proof that the person at the keyboard owns the account, and not just its open session: the
/// password, or a code from the authenticator that is already on.
export const proved = async (
  me: User,
  body: { password?: unknown; code?: unknown },
): Promise<boolean> => {
  const password = textOf(body.password);
  const code = textOf(body.code);
  return (
    (!!password && (await checkPassword(password, me.passwordHash))) ||
    (!!code && (await spendAuthenticatorCode(me, code)))
  );
};

/// Everything the account has. The password first: a wrong one must not use up the code typed beside it.
export const provedInFull = async (me: User, password: string, code: string): Promise<boolean> =>
  (await checkPassword(password, me.passwordHash)) &&
  (me.totpSecret === null || (await spendAuthenticatorCode(me, code)));
