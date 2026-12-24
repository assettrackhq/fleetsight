// The TachoSync link over HTTP. The API key comes in on a body and is never answered, logged or
// put in an audit row; the audit names the company.
import { tachoSyncCompaniesBody, tachoSyncLinkBody } from '@routly/contract';
import { Hono } from 'hono';
import {
  linkSync,
  startSync,
  syncCompanies,
  syncState,
  unlinkSync,
} from '../domain/tacho/index.js';
import { inBackground } from '../infra/background.js';
import { failed } from '../infra/log.js';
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
  const started = await startSync();
  if ('skipped' in started) {
    return started.skipped === 'offline'
      ? c.json({ error: 'TachoSync is switched off on this install' }, 502)
      : c.json({ error: 'TachoSync is not linked' }, 404);
  }
  const { begun, ended } = started;
  // Answered while the import goes on: a proxy gives up on an answer long before a first import ends.
  if (begun) inBackground(ended, (err) => failed('TachoSync import failed', err));
  const state = await syncState();
  if (begun) await audited(c, 'tacho.sync.run', state.company?.id ?? 'tachosync');
  return c.json(state);
});
