// A name the pre-check let through and the unique index refused answers as the pre-check would.
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { sensorTemplate, sensorTemplateEntry } = await import('../../db/schema.js');
const { takenRefusal } = await import('./templateWrites.js');

const caught = (work: () => Promise<unknown>) =>
  work().then(
    () => null,
    (error: unknown) => error,
  );

it('maps a unique violation on a template or an entry name to the 400 of the pre-check', async () => {
  await db.insert(sensorTemplate).values({ id: 'a', name: 'Bus' });
  const template = await caught(() => db.insert(sensorTemplate).values({ id: 'b', name: 'bus' }));
  expect(takenRefusal(template, 'bus')).toEqual({ error: 'bus: another template has this name' });
  const row = {
    templateId: 'a',
    type: 'custom' as const,
    icon: 'dot' as const,
    formulas: ['din.0'],
  };
  await db.insert(sensorTemplateEntry).values({ ...row, id: 'x', position: 0, name: 'Door' });
  const entry = await caught(() =>
    db.insert(sensorTemplateEntry).values({ ...row, id: 'y', position: 1, name: 'DOOR' }),
  );
  expect(takenRefusal(entry, 'DOOR')).toEqual({ error: 'DOOR: another sensor has this name' });
  expect(takenRefusal(new Error('other'), 'x')).toBeNull();
});
