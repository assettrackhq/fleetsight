// That naming the stand is done once: a stand an owner configured, with an install name and a zone
// but no fleet name, is left as it is by a later run, and a fresh one is named.

import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { setting } = await import('../db/schema.js');
const { readSettings } = await import('../domain/settings/index.js');
const { nameStand } = await import('./settings.js');

it('names a fresh stand once and leaves a configured one alone', async () => {
  await nameStand();
  expect(await readSettings()).toMatchObject({
    fleetName: 'Wisła Kurier',
    timezone: 'Europe/Warsaw',
  });

  await db.delete(setting);
  const at = new Date();
  await db.insert(setting).values([
    { key: 'installName', value: 'Acme', updatedAt: at },
    { key: 'timezone', value: 'Asia/Tokyo', updatedAt: at },
  ]);
  await nameStand();
  expect(await readSettings()).toMatchObject({
    installName: 'Acme',
    fleetName: 'Acme',
    timezone: 'Asia/Tokyo',
  });
});
