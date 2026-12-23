// What each role may do, from the one table in @routly/contract: the server refuses by
// those rows, and the console reads them only to stop offering a button that would be refused.

import type { Action, Role } from '@routly/contract';
import { can as allows, KEY_ACTIONS, keyCeiling } from '@routly/contract/plain';
import type { Me } from '@/api';
import { m } from '@/paraglide/messages.js';

export type { Action };
export { KEY_ACTIONS, keyCeiling };

/// The screens hold the signed-in person, not their role, and ask before that person is loaded.
export function can(who: Me | Role | null | undefined, action: Action): boolean {
  if (!who) return false;
  return allows(typeof who === 'string' ? who : who.role, action);
}

/** The sentence a disabled control explains itself with, rather than a silent dead button. */
export const WHY_NOT = m.shell_tip_read_only();
