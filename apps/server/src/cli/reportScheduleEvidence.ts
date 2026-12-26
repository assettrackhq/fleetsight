// Hosted-only evidence: a real production API, real persisted jobs and a loopback SMTP relay.
// The fixture owns its own PGlite folders and ports; nothing imports it in the production server.
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { SMTPServer } from 'smtp-server';

if (!process.env.CI || !process.env.FS_REPORT_SCHEDULE_EVIDENCE) {
  throw new Error('The scheduled-report evidence fixture is hosted CI only.');
}
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
if (!email || !password) throw new Error('The evidence fixture needs its owner credentials.');
const folder = await mkdtemp(resolve(os.tmpdir(), 'report-schedule-'));
const recovered = new Set<string>();
const recoverAttempts = new Set<string>();
const relay = new SMTPServer({
  authOptional: true,
  logger: false,
  disabledCommands: ['STARTTLS'],
  onRcptTo(address, _session, callback) {
    if (address.address.startsWith('refused-')) {
      callback(new Error('550 Refused for this recipient'));
      return;
    }
    if (address.address.startsWith('recover-') && !recoverAttempts.has(address.address)) {
      recoverAttempts.add(address.address);
      callback(new Error('451 This recipient may be retried'));
      return;
    }
    callback(null);
  },
  onData(stream, session, callback) {
    stream.on('data', () => {});
    stream.on('end', () => {
      // The real retry path must not contact a recipient whose first SMTP exchange succeeded.
      const address = session.envelope.rcptTo.find((one) => one.address.startsWith('recover-'));
      if (address && recovered.has(address.address)) {
        callback(new Error('The evidence relay rejected a duplicate accepted-recipient exchange.'));
        return;
      }
      if (address) recovered.add(address.address);
      callback();
    });
  },
});
let smtpPort: number | undefined;
if (!process.env.FS_REPORT_SCHEDULE_NO_MAIL) {
  await new Promise<void>((done) => relay.listen(0, '127.0.0.1', done));
  const address = relay.server.address();
  if (!address || typeof address === 'string')
    throw new Error('The evidence SMTP port is missing.');
  smtpPort = address.port;
}
process.env.FS_DATABASE_DIR = resolve(folder, 'pg');
process.env.FS_MEDIA_DIR = resolve(folder, 'media');
process.env.FS_SECURE_COOKIE = 'false';
process.env.FS_SMTP_URL = smtpPort ? `smtp://127.0.0.1:${smtpPort}?tls=false` : '';
process.env.FS_MAIL_FROM = smtpPort ? 'reports@example.test' : '';
process.env.FS_GEOCODER_URL = '';
process.env.FS_VIN_DECODER_URL = '';

// Environment must precede these imports: server configuration and storage are established once.
const { buildApp } = await import('../app.js');
const { hashPassword } = await import('../auth/password.js');
const { withOrg } = await import('../db/org.js');
const { seedOwner } = await import('./commands.js');
const { addPerson, personByEmail, personOrg } = await import('../domain/people/index.js');
const { maintainReportSchedules } = await import('../domain/dashboards/index.js');
const { openDeps } = await import('../ports/open.js');
const deps = await openDeps();
const stopped = new AbortController();
const app = buildApp(deps, (routes) => {
  // The CI clock calls the production scheduler in this API process, not a second database process.
  routes.post('/__scheduled-report-boundary', async (c) => {
    if (process.env.FS_REPORT_SCHEDULE_NO_MAIL)
      return c.json({ error: 'this fixture does not run scheduled delivery' }, 404);
    const body = (await c.req.json()) as { at?: string };
    const at = new Date(body.at ?? '');
    if (!body.at || Number.isNaN(at.getTime()))
      return c.json(
        { error: 'the CI evidence boundary must be an ISO wall-clock boundary', zone: 'invalid' },
        400,
      );
    const owner = await personByEmail(email);
    const org = owner ? await personOrg(owner.id) : undefined;
    if (!org) return c.json({ error: 'the fixture owner is missing' }, 500);
    await withOrg(org, () => maintainReportSchedules(at, stopped.signal));
    return c.json({ ok: true });
  });
});
await seedOwner({ email, password });
const owner = await personByEmail(email);
const org = owner ? await personOrg(owner.id) : undefined;
if (!org) throw new Error('The evidence owner has no organisation.');
await withOrg(org, async () => {
  for (const width of [1280, 375]) {
    for (const kind of ['Accepted', 'Failed']) {
      await addPerson({
        name: `${kind} recipient ${width}`,
        email: `${kind === 'Accepted' ? 'recover' : 'refused'}-${width}@example.test`,
        role: 'operator',
        passwordHash: await hashPassword(password),
      });
    }
  }
});
const http = serve({
  fetch: app.fetch,
  port: Number(process.env.FS_REPORT_SCHEDULE_PORT) || 5811,
  hostname: '127.0.0.1',
});
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  stopped.abort();
  http.close(() => {
    const closed = () => {
      void deps.database.close().finally(() => process.exit(0));
    };
    if (smtpPort) relay.close(closed);
    else closed();
  });
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
