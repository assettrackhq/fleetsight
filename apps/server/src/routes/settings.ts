// The install's settings over HTTP, and the connection details an owner reads but cannot change.
import { type StoredSettings, storedSettings } from '@fleetsight/contract';
import { Hono } from 'hono';
import { env } from '../config/env.js';
import {
  eventTypes,
  readSettings,
  type SettingsChange,
  updateSettings,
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
  }),
);

settings.put('/', may('settings.write'), async (c) => {
  const body = await bodyOf<SettingsChange>(c);
  const before = await readSettings();
  const result = await updateSettings(body);
  if ('error' in result) return c.json({ error: result.error }, 400);
  /// The keys and not the values: which setting an owner moved is the question a log is asked.
  /// Read off what changed, not off the body: a field the body names with a value that is skipped
  /// was not written.
  const stored = Object.keys(storedSettings.shape) as (keyof StoredSettings)[];
  const fields = stored.filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(result[key]),
  );
  await audited(c, 'settings.write', 'settings', { fields });
  return c.json(Object.fromEntries(stored.map((key) => [key, result[key]])));
});

/// Read with no session: the sign-in page and a public link are drawn in it. An install serving
/// several organisations answers the plain brand here, because nothing in the request names one.
export const brandPublic = new Hono<Vars>();

brandPublic.get('/', async (c) => {
  const { installName, brand } = await readSettings();
  return c.json({ name: installName, ...brand });
});
