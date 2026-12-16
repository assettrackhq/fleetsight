// The TachoSync link over HTTP. The API key comes in on a body and is never answered, logged or
// put in an audit row; the audit names the company.
import { tachoSyncCompaniesBody, tachoSyncLinkBody } from '@fleetsight/contract';
import { Hono } from 'hono';
import { linkSync, syncCompanies, syncOnce, syncState, unlinkSync } from '../domain/tacho/index.js';
import { audited, bodyOf, may, type Vars } from './kit.js';

export const tachoSync = new Hono<Vars>();

tachoSync.get('/', may('tacho.read'), async (c) => c.json(await syncState()));

tachoSync.post('/companies', may('settings.write'), async (c) => {
  const body = tachoSyncCompaniesBody.safeParse(await bodyOf<object>(c));
  if (!body.success) return c.json({ error: 'apiKey is required' }, 400);
  const found = await syncCompanies(body.data.apiKey);
  if ('error' in found) return c.json({ error: found.error }, found.status);
  return c.json(found);
});

tachoSync.put('/', may('settings.write'), async (c) => {
  const body = tachoSyncLinkBody.safeParse(await bodyOf<object>(c));
  if (!body.success) {
    return c.json({ error: 'apiKey and companyId, a TachoSync company id, are required' }, 400);
  }
  const { apiKey, companyId } = body.data;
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
  const state = await syncOnce();
  /// Asked after the run, not before it: an unlink between a check and the run would otherwise
  /// answer as an install with the import switched off.
  if (!state) {
    return (await syncState()).configured
      ? c.json({ error: 'TachoSync is switched off on this install' }, 502)
      : c.json({ error: 'TachoSync is not linked' }, 404);
  }
  await audited(c, 'tacho.sync.run', state.company?.id ?? 'tachosync', {
    imported: state.imported,
  });
  return c.json(state);
});
