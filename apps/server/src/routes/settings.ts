// The install's settings over HTTP, and the connection details an owner reads but cannot change.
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

settings.get('/', signedIn, async (c) =>
  c.json({
    ...(await readSettings()),
    /// What an installer types into the camera. Read off the screen, not out of a compose file.
    camera: { host: env.publicHost, ...env.cameraPorts },
    mail: { configured: mailConfigured(), from: env.mailFrom, link: env.consoleUrl },
    eventTypes: await eventTypes(),
  }),
);

settings.put('/', may('settings.write'), async (c) => {
  const body = await bodyOf<SettingsChange>(c);
  const result = await updateSettings(body);
  if ('error' in result) return c.json({ error: result.error }, 400);
  /// The keys and not the values: which setting an owner moved is the question a log is asked.
  /// A brand field is named on its own, so "the logo changed" reads apart from "the colour did".
  const fields = Object.keys(body).flatMap((key) =>
    key === 'brand' && body.brand ? Object.keys(body.brand).map((one) => `brand.${one}`) : [key],
  );
  await audited(c, 'settings.write', 'settings', { fields });
  return c.json(result);
});

/// Read with no session: the sign-in page and a public link are drawn in it. An install serving
/// several organisations answers the plain brand here, because nothing in the request names one.
export const brandPublic = new Hono<Vars>();

brandPublic.get('/', async (c) => {
  const { installName, brand } = await readSettings();
  return c.json({ name: installName, ...brand });
});
