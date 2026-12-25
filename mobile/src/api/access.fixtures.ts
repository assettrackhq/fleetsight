// Role fixtures built from the client's generated enums, not a second permission table.
import { ACTIONS, type Action, type Allowed, type Role } from './schema';

export const accessFixture = (role: Role, allowed: Action[]): Allowed => ({
  role,
  actions: [...ACTIONS],
  allowed,
});

/** Deliberately minimal capabilities; these never stand in for the server's ALLOW table. */
export const ACCESS_FIXTURES = {
  owner: accessFixture('owner', ['media.delete', 'card.write', 'media.share', 'drivers.read']),
  operator: accessFixture('operator', ['card.write', 'media.share', 'drivers.read']),
  viewer: accessFixture('viewer', []),
} satisfies Record<Role, Allowed>;
