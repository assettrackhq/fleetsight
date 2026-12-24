// The install's settings over HTTP, and the connection details an owner reads but cannot change.
import { type StoredSettings, storedSettings } from '@routly/contract';
import { Hono } from 'hono';
import { passkeySite } from '../access/passkeySite.js';
import { env } from '../config/env.js';
import {
  changeSettings,
  eventTypes,
  readSettings,
  type SettingsChange,
  softDeleteOrganization,
  unitsLeft,
} from '../domain/settings/index.js';
import { mailConfigured } from '../infra/mail.js';
import { audited, bodyOf, may, signedIn, type Vars } from './kit.js';

export const settings = new Hono<Vars>();

/// The brand is answered by /v1/brand alone; settings do not carry it.
const omitBrand = ({ brand: _, ...rest }: Awaited<ReturnType<typeof readSettings>>) => rest;

settings.get('/', signedIn, async (c) =>
  c.json({
    ...omitBrand(await readSettings()),
    /// What an installer types into the camera. Read off the screen, not out of a compose file.
    camera: { host: env.publicHost, ...env.cameraPorts },
    mail: { configured: mailConfigured(), from: env.mailFrom, link: env.consoleUrl },
    eventTypes: await eventTypes(),
    unitsLeft: await unitsLeft(),
  }),
);

settings.delete('/organization', may('organization.delete'), async (c) => {
  const { name } = await bodyOf<{ name: string }>(c);
  const done = await softDeleteOrganization(name);
  if ('error' in done) {
    if (done.units !== undefined) return c.json({ error: done.error, units: done.units }, 409);
    return c.json({ error: done.error }, 400);
  }
  await audited(c, 'organization.delete', 'organization');
  return c.json({ ok: true });
});

settings.put('/', may('settings.write'), async (c) => {
  const body = await bodyOf<SettingsChange>(c);
  const done = await changeSettings(body);
  if ('error' in done) return c.json({ error: done.error }, 400);
  /// The keys and not the values: which setting an owner moved is the question a log is asked.
  if (done.changed.length > 0)
    await audited(c, 'settings.write', 'settings', { fields: done.changed });
  const stored = Object.keys(storedSettings.shape) as (keyof StoredSettings)[];
  return c.json(Object.fromEntries(stored.map((key) => [key, done.saved[key]])));
});

/// Read with no session: the sign-in page and a public link are drawn in it. An install serving
/// several organisations answers the plain brand here, because nothing in the request names one.
export const brandPublic = new Hono<Vars>();

brandPublic.get('/', async (c) => {
  const { installName, brand } = await readSettings();
  return c.json({ name: installName, passkeyOrigin: passkeySite()?.origin ?? null, ...brand });
});
