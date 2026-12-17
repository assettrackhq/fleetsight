// A person's name is stored whole and in two parts; every write keeps them in step.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { user } = await import('../../db/schema.js');
const { acceptInvite, makeInvite } = await import('../../access/invite.js');
const { addPerson, fullName, setProfile, splitName, updatePerson } = await import('./index.js');

it('splits at the first space and joins back', () => {
  expect(splitName('Ada King Lovelace')).toEqual({ firstName: 'Ada', lastName: 'King Lovelace' });
  expect(splitName('Plato')).toEqual({ firstName: 'Plato', lastName: '' });
  expect(fullName('Ada', '')).toBe('Ada');
  expect(fullName('Ada', 'Lovelace')).toBe('Ada Lovelace');
});

const made = (email: string, name: string) =>
  addPerson({ email, name, role: 'viewer', passwordHash: 'x' });

it('keeps the parts when a person is added, renamed or given a profile', async () => {
  const one = await made('names-a@example.com', 'Al Bo');
  expect(one).toMatchObject({ firstName: 'Al', lastName: 'Bo' });

  const renamed = await updatePerson(one.id, { name: 'Bo Ek' });
  expect(renamed).toMatchObject({ person: { firstName: 'Bo', lastName: 'Ek', name: 'Bo Ek' } });

  const set = await setProfile(one.id, 'Ada', 'Lovelace');
  expect(set).toMatchObject({ firstName: 'Ada', lastName: 'Lovelace', name: 'Ada Lovelace' });
});

it('stores the parts of an accepted invitation', async () => {
  const boss = await made('names-boss@example.com', 'Boss');
  const { token } = await makeInvite({
    email: 'names-cy@example.com',
    role: 'viewer',
    createdBy: boss.id,
  });
  await acceptInvite(token, 'Cy Do', 'a password long enough');
  const row = (await db.select().from(user).where(eq(user.email, 'names-cy@example.com')))[0];
  expect(row).toMatchObject({ firstName: 'Cy', lastName: 'Do', name: 'Cy Do' });
});
