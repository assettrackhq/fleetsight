// Who may do what. The table itself is in @fleetsight-core/contract, so the console greys a button
// out from the same rows the guard refuses by; this file is where the server names them.
import { ACTIONS, type Action, allowedOf, can, ROLES, type Role } from '@fleetsight-core/contract';

export { ACTIONS, type Action, allowedOf, can, ROLES, type Role };
export const isRole = (value: unknown): value is Role => ROLES.includes(value as Role);
