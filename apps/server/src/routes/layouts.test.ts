// Pins the saved-layout routes to the console's wall: tiles in order, sixteen at most,
// one wall per name, and one person never seeing or deleting another's layout.

import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { layout, user } = await import('../db/schema.js');
const { layouts } = await import('./layouts.js');
const { Hono } = await import('hono');

const mine: User = {
  id: 'u1',
  email: 'me@example.com',
  name: 'Me',
  role: 'operator',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const other: User = { ...mine, id: 'u2', email: 'other@example.com', name: 'Other' };

await db.insert(user).values([mine, other]);

function appFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', async (c, next) => {
    c.set('user', who);
    await next();
  });
  app.route('/', layouts);
  return app;
}

const asMine = appFor(mine);
const asOther = appFor(other);

type Tile = { id: string; vehicleId: string; channel: number; span: 1 | 2 };
type Layout = { id: string; name: string; tiles: Tile[]; updatedAt: string };

async function post(app: typeof asMine, body: unknown): Promise<Response> {
  return await app.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function saved(res: Response): Promise<Layout> {
  expect(res.status).toBe(201);
  return (await res.json()) as Layout;
}

it('saves a wall and reads it back with the tiles in the order they were sent', async () => {
  const body = await saved(
    await post(asMine, {
      name: 'Ops floor',
      tiles: [
        { vehicleId: 'veh-b', channel: 2, span: 2 },
        { vehicleId: 'veh-a', channel: 1, span: 1 },
        { vehicleId: 'veh-c', channel: 8, span: 2 },
      ],
    }),
  );

  expect(body.id).not.toBe('');
  expect(body.name).toBe('Ops floor');
  expect(body.tiles.map((tile) => tile.vehicleId)).toEqual(['veh-b', 'veh-a', 'veh-c']);
  expect(body.tiles.map((tile) => tile.channel)).toEqual([2, 1, 8]);
  expect(body.tiles.map((tile) => tile.span)).toEqual([2, 1, 2]);
  expect(body.tiles.every((tile) => tile.id !== '')).toBe(true);
  expect(new Date(body.updatedAt).toISOString()).toBe(body.updatedAt);

  const listed = await asMine.request('/');
  const { layouts: all } = (await listed.json()) as { layouts: Layout[] };
  const read = all.find((one) => one.id === body.id);
  expect(read).toBeDefined();
  expect(read?.tiles.map((tile) => tile.vehicleId)).toEqual(['veh-b', 'veh-a', 'veh-c']);
});

it('refuses a seventeenth tile and a tile with no vehicle or a channel of 0', async () => {
  const seventeen = Array.from({ length: 17 }, (_, i) => ({
    vehicleId: `veh-${i}`,
    channel: 1,
    span: 1,
  }));
  const tooMany = await post(asMine, { name: 'Too many', tiles: seventeen });
  expect(tooMany.status).toBe(400);
  expect(await tooMany.json()).toEqual({ error: '16 tiles at the most' });

  const noVehicle = await post(asMine, {
    name: 'No vehicle',
    tiles: [{ vehicleId: '', channel: 1, span: 1 }],
  });
  expect(noVehicle.status).toBe(400);
  expect(await noVehicle.json()).toEqual({ error: 'a tile is a vehicle and a channel' });

  const noChannel = await post(asMine, {
    name: 'No channel',
    tiles: [{ vehicleId: 'veh-a', channel: 0, span: 1 }],
  });
  expect(noChannel.status).toBe(400);
  expect(await noChannel.json()).toEqual({ error: 'a tile is a vehicle and a channel' });

  const listed = await asMine.request('/');
  const { layouts: all } = (await listed.json()) as { layouts: Layout[] };
  expect(all.some((one) => one.name === 'Too many' || one.name === 'No vehicle')).toBe(false);
});

it('replaces a layout saved again under the same name, so one name is one wall', async () => {
  const first = await saved(
    await post(asMine, { name: 'Yard', tiles: [{ vehicleId: 'veh-a', channel: 1 }] }),
  );
  const second = await saved(
    await post(asMine, {
      name: 'Yard',
      tiles: [
        { vehicleId: 'veh-b', channel: 4, span: 2 },
        { vehicleId: 'veh-c', channel: 5, span: 1 },
      ],
    }),
  );

  expect(second.id).toBe(first.id);
  expect(second.tiles.map((tile) => tile.vehicleId)).toEqual(['veh-b', 'veh-c']);

  const listed = await asMine.request('/');
  const { layouts: all } = (await listed.json()) as { layouts: Layout[] };
  const yards = all.filter((one) => one.name === 'Yard');
  expect(yards).toHaveLength(1);
  expect(yards[0]?.id).toBe(first.id);
  expect(yards[0]?.tiles.map((tile) => tile.vehicleId)).toEqual(['veh-b', 'veh-c']);
});

it('shows a person only their own layouts', async () => {
  const theirs = await saved(
    await post(asOther, { name: 'Other yard', tiles: [{ vehicleId: 'veh-z', channel: 3 }] }),
  );
  await saved(await post(asMine, { name: 'My yard', tiles: [{ vehicleId: 'veh-y', channel: 6 }] }));

  const mineList = await asMine.request('/');
  const { layouts: seenByMine } = (await mineList.json()) as { layouts: Layout[] };
  expect(seenByMine.some((one) => one.id === theirs.id)).toBe(false);
  expect(seenByMine.some((one) => one.name === 'My yard')).toBe(true);

  const otherList = await asOther.request('/');
  const { layouts: seenByOther } = (await otherList.json()) as { layouts: Layout[] };
  expect(seenByOther.some((one) => one.id === theirs.id)).toBe(true);
  expect(seenByOther.some((one) => one.name === 'My yard')).toBe(false);
});

it("will not delete another person's layout, and says 404 rather than 403", async () => {
  const theirs = await saved(
    await post(asOther, { name: 'Keep me', tiles: [{ vehicleId: 'veh-k', channel: 2 }] }),
  );

  const refused = await asMine.request(`/${theirs.id}`, { method: 'DELETE' });
  expect(refused.status).toBe(404);
  expect(await refused.json()).toEqual({ error: 'no such layout' });

  const missing = await asMine.request('/nobody-made-this', { method: 'DELETE' });
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: 'no such layout' });

  const still = await asOther.request('/');
  const { layouts: seenByOther } = (await still.json()) as { layouts: Layout[] };
  expect(seenByOther.some((one) => one.id === theirs.id)).toBe(true);

  const gone = await asOther.request(`/${theirs.id}`, { method: 'DELETE' });
  expect(gone.status).toBe(200);
  expect(await gone.json()).toEqual({ ok: true });
});

it("keeps a layout saved with no name under 'Layout' and defaults a missing span to 1", async () => {
  const body = await saved(
    await post(asMine, {
      tiles: [
        { vehicleId: 'veh-a', channel: 1, span: 2 },
        { vehicleId: 'veh-b', channel: 2 },
      ],
    }),
  );

  expect(body.name).toBe('Layout');
  expect(body.tiles.map((tile) => tile.span)).toEqual([2, 1]);

  const blank = await saved(await post(asMine, { name: '   ', tiles: [] }));
  expect(blank.name).toBe('Layout');
  expect(blank.tiles).toEqual([]);
});

it('takes sixteen tiles and refuses a channel that is not a whole 1 to 16', async () => {
  const sixteen = Array.from({ length: 16 }, (_, i) => ({
    vehicleId: `veh-${i}`,
    channel: (i % 8) + 1,
  }));
  const body = await saved(await post(asMine, { name: 'Full wall', tiles: sixteen }));
  expect(body.tiles).toHaveLength(16);

  /// Nine channels, a half channel and a channel sent as text all fail the same way: the console
  /// builds this body itself, so a wrong one means a bug there, not a person to be helped.
  for (const channel of [17, 1.5, '2', null]) {
    const refused = await post(asMine, { tiles: [{ vehicleId: 'veh-a', channel }] });
    expect(refused.status, `channel ${String(channel)}`).toBe(400);
    expect(await refused.json()).toEqual({ error: 'a tile is a vehicle and a channel' });
  }

  const wide = await saved(
    await post(asMine, { name: 'Spans', tiles: [{ vehicleId: 'veh-a', channel: 1, span: 3 }] }),
  );
  expect(wide.tiles[0]?.span).toBe(1);
});

it('reads the walls newest first, with tile ids that are never the stored ones', async () => {
  const first = await saved(
    await post(asMine, { name: 'Older', tiles: [{ vehicleId: 'veh-a', channel: 1 }] }),
  );
  await new Promise((done) => setTimeout(done, 5));
  const second = await saved(
    await post(asMine, { name: 'Newer', tiles: [{ vehicleId: 'veh-b', channel: 2 }] }),
  );

  const names = async () => {
    const res = await asMine.request('/');
    const body = (await res.json()) as { layouts: Layout[] };
    return body.layouts;
  };

  const page = await names();
  expect(page.findIndex((one) => one.id === second.id)).toBeLessThan(
    page.findIndex((one) => one.id === first.id),
  );

  /// A tile id is scratch for the console's drag handles, so it is minted per read and must never
  /// be the same twice: a stored id would survive a rename and tie two walls together.
  const again = await names();
  const idsOf = (list: Layout[]) => list.flatMap((one) => one.tiles.map((tile) => tile.id));
  expect(idsOf(page).every((id) => id !== '')).toBe(true);
  for (const id of idsOf(again)) expect(idsOf(page)).not.toContain(id);

  const stored = await db.select().from(layout);
  expect(JSON.stringify(stored)).not.toContain('"id":"tile');
  expect(stored.every((row) => row.tiles.every((tile) => !('id' in tile)))).toBe(true);
});

it('leaves an audit row for saving and deleting a wall', async () => {
  const { audit } = await import('../db/schema.js');
  const { eq } = await import('drizzle-orm');
  const made = await saved(await post(asMine, { name: 'Audited', tiles: [] }));
  await asMine.request(`/${made.id}`, { method: 'DELETE' });

  const rows = await db.select().from(audit).where(eq(audit.target, made.id));
  expect(rows.map((row) => row.action).sort()).toEqual(['layout.delete', 'layout.save']);
  expect(rows.every((row) => row.actorId === 'u1')).toBe(true);
});

it('keeps one wall when the same name is saved twice at once', async () => {
  const body = { name: 'Gate', tiles: [{ vehicleId: 'veh-a', channel: 1 }] };
  const answers = await Promise.all([post(asMine, body), post(asMine, body)]);
  expect(answers.map((answer) => answer.status)).toEqual([201, 201]);
  const { layouts: all } = (await (await asMine.request('/')).json()) as { layouts: Layout[] };
  expect(all.filter((one) => one.name === 'Gate')).toHaveLength(1);
});
