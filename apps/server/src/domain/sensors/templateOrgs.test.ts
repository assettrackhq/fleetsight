// Every organisation holds a template `eh26`, so a template query keyed on its id alone reaches
// another organisation's the moment the view widens past one. `acrossOrgs` inside `withOrg` is that
// view: it runs as fs_system, which sees every row, while `currentOrg()` still names A.
import { eq, inArray } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { organization, sensorTemplate, sensorTemplateEntry, vehicle } = await import(
  '../../db/schema.js'
);
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const { createEntry, deleteTemplate, listTemplates, renameTemplate } = await import(
  './templateWrites.js'
);

const asA = <T>(work: () => Promise<T>) => withOrg('to-a', () => acrossOrgs(work));
const both = () =>
  acrossOrgs(() =>
    db
      .select({ org: sensorTemplate.orgId, name: sensorTemplate.name })
      .from(sensorTemplate)
      .where(inArray(sensorTemplate.orgId, ['to-a', 'to-b']))
      .orderBy(sensorTemplate.orgId, sensorTemplate.id),
  );

beforeAll(async () => {
  await acrossOrgs(() =>
    db.insert(organization).values([
      { id: 'to-a', name: 'A' },
      { id: 'to-b', name: 'B' },
    ]),
  );
  await withOrg('to-b', () =>
    db
      .insert(vehicle)
      .values({ id: 'tob-1', ident: 'tob-1', name: 'B1', sensorTemplateId: 'eh26' }),
  );
});

it("lists A's template with A's entries only and counts none of B's units", async () => {
  const listed = (await asA(() => listTemplates())).filter((t) => t.id === 'eh26');
  expect(listed).toHaveLength(1);
  expect(listed[0]?.entries.map((e) => e.id)).toEqual(['ignition', 'mileage', 'storage', 'signal']);
  expect(listed[0]?.units).toBe(0);
});

it("adds an entry to A's template at A's next place", async () => {
  const made = await asA(() =>
    createEntry('eh26', { name: 'Door', type: 'custom', formulas: ['din.0'] }),
  );
  expect(made && 'error' in made ? made.error : null).toBeNull();
  const rows = await acrossOrgs(() =>
    db
      .select({ org: sensorTemplateEntry.orgId, position: sensorTemplateEntry.position })
      .from(sensorTemplateEntry)
      .where(eq(sensorTemplateEntry.name, 'Door')),
  );
  expect(rows).toEqual([{ org: 'to-a', position: 4 }]);
});

it("renames and deletes A's template without touching B's", async () => {
  const renamed = await asA(() => renameTemplate('eh26', { name: 'Renamed' }));
  expect(renamed && 'error' in renamed ? renamed.error : null).toBeNull();
  expect(await both()).toEqual([
    { org: 'to-a', name: 'Renamed' },
    { org: 'to-a', name: 'Teltonika FMB130' },
    { org: 'to-a', name: 'Teltonika FMB920' },
    { org: 'to-a', name: 'Teltonika FMC130' },
    { org: 'to-a', name: 'Streamax N9M' },
    { org: 'to-b', name: 'JT/T 808 EH26' },
    { org: 'to-b', name: 'Teltonika FMB130' },
    { org: 'to-b', name: 'Teltonika FMB920' },
    { org: 'to-b', name: 'Teltonika FMC130' },
    { org: 'to-b', name: 'Streamax N9M' },
  ]);
  // B's unit follows B's template, which is no reason to keep A's.
  const gone = await asA(() => deleteTemplate('eh26'));
  expect(gone && 'error' in gone ? gone.error : null).toBeNull();
  expect(await both()).toEqual([
    { org: 'to-a', name: 'Teltonika FMB130' },
    { org: 'to-a', name: 'Teltonika FMB920' },
    { org: 'to-a', name: 'Teltonika FMC130' },
    { org: 'to-a', name: 'Streamax N9M' },
    { org: 'to-b', name: 'JT/T 808 EH26' },
    { org: 'to-b', name: 'Teltonika FMB130' },
    { org: 'to-b', name: 'Teltonika FMB920' },
    { org: 'to-b', name: 'Teltonika FMC130' },
    { org: 'to-b', name: 'Streamax N9M' },
  ]);
});
