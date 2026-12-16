// The TachoSync link over HTTP. The API key comes in on a body and is never answered, logged or
// put in an audit row; the audit names the company.
import { Hono } from 'hono';
import { linkSync, syncCompanies, syncOnce, syncState, unlinkSync } from '../domain/tacho/index.js';
import { audited, bodyOf, may, textOf, type Vars } from './kit.js';

export const tachoSync = new Hono<Vars>();

tachoSync.get('/', may('tacho.read'), async (c) => c.json(await syncState()));

tachoSync.post('/companies', may('settings.write'), async (c) => {
  const apiKey = textOf((await bodyOf<{ apiKey?: unknown }>(c)).apiKey).trim();
  if (!apiKey) return c.json({ error: 'apiKey is required' }, 400);
  const found = await syncCompanies(apiKey);
  if ('error' in found) return c.json({ error: found.error }, found.status);
  return c.json(found);
});

tachoSync.put('/', may('settings.write'), async (c) => {
  const body = await bodyOf<{ apiKey?: unknown; companyId?: unknown }>(c);
  const apiKey = textOf(body.apiKey).trim();
  const companyId = textOf(body.companyId).trim();
  if (!apiKey || !companyId) return c.json({ error: 'apiKey and companyId are required' }, 400);
  const linked = await linkSync(apiKey, companyId);
  if ('error' in linked) return c.json({ error: linked.error }, linked.status);
  await audited(c, 'tacho.sync.link', companyId, { company: linked.company?.name ?? null });
  return c.json(linked);
});

tachoSync.delete('/', may('settings.write'), async (c) => {
  if (await unlinkSync()) await audited(c, 'tacho.sync.unlink', 'tachosync');
  return c.json({ ok: true as const });
});

tachoSync.post('/run', may('settings.write'), async (c) => {
  if (!(await syncState()).configured) return c.json({ error: 'TachoSync is not linked' }, 404);
  const state = await syncOnce();
  if (!state) return c.json({ error: 'TachoSync is switched off on this install' }, 502);
  await audited(c, 'tacho.sync.run', state.company?.id ?? 'tachosync', {
    imported: state.imported,
  });
  return c.json(state);
});
