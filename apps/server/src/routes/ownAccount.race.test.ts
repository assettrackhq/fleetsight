// PGlite holds its one connection for a whole transaction. Let the independent requests overlap
// only at the target-user read, rather than taking the entire connection out from under PGlite.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

// Proof turns are not the row lock under test. Both signed-in requests need to enter their
// credential checks instead of rejecting the second one at the shared throttle.
vi.mock('../infra/throttle.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infra/throttle.js')>()),
  takeTurn: async () => async () => {},
}));

const { db } = await import('../db/client.js');
const { user, trash } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { createApiKey, readApiKey } = await import('../access/apikey.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const app = buildApp(deps());
const PASSWORD = 'a password long enough';
const passwordHash = await hashPassword(PASSWORD);
const post = (path: string, body: unknown, cookie: string) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

/**
 * The first target-person SELECT belongs to self-deletion, after its fresh proof. Hold it before
 * it reaches SQL, let a second real password-change request finish, and then read the new row.
 * The production read locks the row. Without that lock the same pause would still return 409
 * here: both versions of the code would read the password change that committed before the release.
 */
function beforeTargetRead() {
  const base = deps().database.db;
  let started = () => {};
  let resume = () => {};
  const reading = new Promise<void>((done) => {
    started = done;
  });
  const release = new Promise<void>((done) => {
    resume = done;
  });
  const transaction = vi
    .spyOn(base, 'transaction')
    .mockImplementation(((work: (tx: typeof base) => Promise<unknown>) => work(base)) as never);
  const readRows = base.select.bind(base);
  let pausing = false;
  let targetLocked = false;

  const query = (target: object, person: boolean): object =>
    new Proxy(target, {
      get(from, key) {
        const value = Reflect.get(from, key, from);
        if (key === 'then' && person && !pausing) {
          pausing = true;
          return (ok: (rows: unknown) => unknown, bad: (error: unknown) => unknown) => {
            started();
            return release.then(() =>
              (value as (...fns: unknown[]) => unknown).call(from, ok, bad),
            );
          };
        }
        return typeof value === 'function'
          ? (...args: unknown[]) => {
              if (key === 'for' && person && args[0] === 'update') targetLocked = true;
              const next = value.apply(from, args);
              return typeof next === 'object' && next !== null ? query(next, person) : next;
            }
          : value;
      },
    });
  const select = vi.spyOn(base, 'select').mockImplementation(((
    fields?: Record<string, unknown>,
  ) => {
    // A full account read selects signInVersion; the owner count and session join do not.
    return query(readRows(fields as never), !!fields?.signInVersion);
  }) as never);
  return {
    reading,
    targetLocked: () => targetLocked,
    resume: () => resume(),
    restore: () => {
      select.mockRestore();
      transaction.mockRestore();
      resume();
    },
  };
}

it('refuses a non-owner deletion after an intervening password change commits', async () => {
  const id = 'delete-racing-viewer';
  const email = 'delete-racing-viewer@example.com';
  await db.insert(user).values({ id, email, name: 'Viewer', role: 'viewer', passwordHash });
  const signIn = () => post('/v1/auth/sign-in', { email, password: PASSWORD }, '');
  const firstResponse = await signIn();
  const otherResponse = await signIn();
  expect(firstResponse.status).toBe(200);
  expect(otherResponse.status).toBe(200);
  const first = firstResponse.headers.get('set-cookie')!;
  const other = otherResponse.headers.get('set-cookie')!;
  const key = await createApiKey({
    name: 'own',
    owner: { id, name: 'Viewer', role: 'viewer' },
  });
  const gate = beforeTargetRead();
  try {
    const deleting = app.request('/v1/auth/me', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', cookie: first },
      body: JSON.stringify({ password: PASSWORD }),
    });
    await gate.reading;
    // The version check is sound only while the target row itself is locked. This assertion is
    // what makes the same regression fail when the locked read is replaced by personById.
    expect(gate.targetLocked()).toBe(true);
    const changed = await post(
      '/v1/auth/password',
      { current: PASSWORD, next: 'a replacement password long enough' },
      other,
    );
    expect(changed.status).toBe(200);
    gate.resume();
    expect((await deleting).status).toBe(409);
    expect(await db.select({ id: user.id }).from(user).where(eq(user.id, id))).toHaveLength(1);
    expect(
      await db.select({ id: trash.id }).from(trash).where(eq(trash.recordId, id)),
    ).toHaveLength(0);
    const stored = await readApiKey(key.token);
    expect(stored).toMatchObject({ key: { id: key.row.id, revokedAt: null } });
  } finally {
    gate.restore();
  }
});
