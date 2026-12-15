// A card an alert's task puts on the board is news to whoever asked for urgent letters, so the run
// that made it writes them, without waiting for the letters' own sweep.
import { expect, it, vi } from 'vitest';

const letters = vi.hoisted(() => [] as { to: string[]; subject: string }[]);
vi.mock('../infra/mail.js', () => ({
  mailConfigured: () => true,
  sendMail: async (letter: { to: string | string[]; subject: string }) => {
    letters.push({ ...letter, to: [letter.to].flat() });
    return true;
  },
}));

const { PLAIN_NOTIFYING } = await import('@fleetsight-core/contract');
const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { alert, alertAction, alertFiring, event, user, vehicle } = await import('../db/schema.js');
const { saveAlert } = await import('../domain/alerts/index.js');
const { firingsJob } = await import('./firings.js');

it('writes the urgent letter for a card an alert made in the same run', async () => {
  const now = new Date();
  await db.insert(vehicle).values({ id: 'van', ident: 'cam-van', name: 'Van 7' });
  await db.insert(user).values({
    id: 'una',
    email: 'una@fleet.test',
    role: 'operator',
    passwordHash: '',
    notifying: { ...PLAIN_NOTIFYING, mail: 'urgent', atLeast: 0 },
    alertedUpTo: new Date(now.getTime() - 60_000),
  });
  const saved = await saveAlert(
    {
      name: 'Speeding',
      level: 'critical',
      trigger: { kind: 'speed', test: 'above', above: 90 },
      actions: [{ kind: 'task', assignee: null, note: '' }],
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  const [row] = await db.select().from(alert).where(eq(alert.id, saved.id));
  await db.insert(alertFiring).values({
    id: 'f-1',
    alertId: saved.id,
    alertName: 'Speeding',
    level: 'critical',
    vehicleId: 'van',
    unitName: 'Van 7',
    key: `alert:${saved.id}:t-1`,
    at: new Date(now.getTime() - 10_000),
    edge: 'start',
    trigger: {},
    status: 'fired',
  });
  await db.insert(alertAction).values({
    id: 'f-1-a0',
    firingId: 'f-1',
    index: 0,
    kind: 'task',
    action: row!.actions[0]!,
    status: 'waiting',
  });

  await firingsJob.run(new AbortController().signal);

  expect((await db.select().from(event)).map((card) => card.type)).toEqual(['alert']);
  expect(letters.flatMap((letter) => letter.to)).toEqual(['una@fleet.test']);
});
