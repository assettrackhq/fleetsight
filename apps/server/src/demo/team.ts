// The stand's team: two operators who work the board and a viewer who only watches it. None of
// them can sign in; the person showing the stand signs in as the owner `seed` made.

import { hashPassword, randomPassword } from '../auth/password.js';
import type { User } from '../db/schema.js';
import { addPerson, personByEmail } from '../domain/people/index.js';

const TEAM: { name: string; email: string; role: User['role'] }[] = [
  { name: 'Zofia Mazur', email: 'zofia.mazur@example.com', role: 'operator' },
  { name: 'Adam Krawczyk', email: 'adam.krawczyk@example.com', role: 'operator' },
  { name: 'Jan Grabowski', email: 'jan.grabowski@example.com', role: 'viewer' },
];

/** The team in the order above; a second fill finds them and adds nobody. */
export async function makeTeam(): Promise<User[]> {
  const team: User[] = [];
  for (const one of TEAM) {
    const found = await personByEmail(one.email);
    team.push(
      found ?? (await addPerson({ ...one, passwordHash: await hashPassword(randomPassword()) })),
    );
  }
  return team;
}
