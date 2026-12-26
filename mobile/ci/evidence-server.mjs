// Only the unsigned hosted navigation flow starts this collector. The app's transport sends this
// journal itself, never a request body or a header. It is a collector, never an API stand or proxy.

import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';

const EXPECTED = resolve(process.env.MOBILE_EVIDENCE_EXPECTED ?? '');
const OUTPUT = resolve(process.env.MOBILE_EVIDENCE_JOURNAL ?? '');
if (!process.env.MOBILE_EVIDENCE_EXPECTED || !process.env.MOBILE_EVIDENCE_JOURNAL) {
  throw new Error('The evidence collector needs an expected-request file and a journal path.');
}
const expected = JSON.parse(readFileSync(EXPECTED, 'utf8'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const matches = (expectedRead, row) =>
  expectedRead.method === row.method &&
  expectedRead.path === row.path &&
  same(expectedRead.query, row.query);
const isRequest = (row) =>
  row &&
  ['GET', 'POST'].includes(row.method) &&
  typeof row.path === 'string' &&
  row.path.startsWith('/v1/') &&
  Number.isInteger(row.status) &&
  row.status >= 100 &&
  row.status <= 599 &&
  Array.isArray(row.query) &&
  row.query.length <= 20 &&
  row.query.every(([key, value]) => typeof key === 'string' && typeof value === 'string') &&
  same(row.query, [...row.query].sort());
const allowed = (row) => expected.some((read) => matches(read, row) && read.status === row.status);
const served = [];
const active = new Set();
let failed = false;
let finishing = false;
mkdirSync(dirname(OUTPUT), { recursive: true });

const completed = (response) =>
  new Promise((done) => {
    let settled = false;
    const settle = (interrupted) => {
      // Premature close may be the only event; finish must win over the normal trailing close.
      if (settled) return;
      settled = true;
      if (interrupted) failed = true;
      done();
    };
    response.once('finish', () => settle(false));
    response.once('error', () => settle(true));
    response.once('close', () => settle(!response.writableFinished));
  });
const receive = async (request, response) => {
  const responded = completed(response);
  const received = new Promise((done) => {
    let text = '';
    let ended = false;
    request.setEncoding('utf8');
    request.on('data', (part) => {
      text += part;
      if (text.length > 4096) request.destroy();
    });
    const interrupted = () => {
      if (ended) return;
      failed = true;
      response.destroy();
      done();
    };
    request.on('aborted', interrupted);
    request.on('error', interrupted);
    request.on('end', () => {
      // A complete request cannot be retroactively invalidated by its response's trailing socket close.
      ended = true;
      try {
        const row = JSON.parse(text);
        if (
          !isRequest(row) ||
          Object.keys(row).sort().join(',') !== 'method,path,query,status' ||
          !allowed(row)
        ) {
          throw new Error('Not an allowed evidence read or its expected status');
        }
        served.push(row);
        appendFileSync(OUTPUT, `${JSON.stringify(row)}\n`);
        if (process.env.MOBILE_EVIDENCE_TEST_TRACE) console.log('EVIDENCE_ACCEPTED');
        response.writeHead(204).end();
        done();
      } catch (error) {
        failed = true;
        response.writeHead(400, { 'Content-Type': 'text/plain' }).end(String(error));
        done();
      }
    });
  });
  await Promise.all([received, responded]);
};
const track = (task) => {
  active.add(task);
  void task.finally(() => active.delete(task));
};
const server = createServer((request, response) => {
  if (request.url === '/finish' && request.method === 'POST') {
    if (finishing) {
      response.writeHead(409).end();
      return;
    }
    finishing = true;
    if (process.env.MOBILE_EVIDENCE_TEST_TRACE) console.log('EVIDENCE_FINISHING');
    const responded = completed(response);
    // The final-request reset gate must listen before the peer closes; finish must not subscribe too late.
    const finalize = () => {
      response.destroy();
      void finish(response, responded).catch((error) => {
        if (!response.headersSent) response.writeHead(500, { Connection: 'close' });
        response.end();
        console.error(error);
        process.exitCode = 1;
      });
    };
    if (
      process.env.MOBILE_EVIDENCE_TEST_TRACE &&
      process.env.MOBILE_EVIDENCE_TEST_RESET === 'finish'
    ) {
      request.socket.once('close', finalize);
    } else
      void finish(response, responded).catch((error) => {
        if (!response.headersSent) response.writeHead(500, { Connection: 'close' });
        response.end();
        console.error(error);
        process.exitCode = 1;
      });
    return;
  }
  if (request.url !== '/request' || request.method !== 'POST') {
    response.writeHead(404).end();
    return;
  }
  if (finishing) {
    failed = true;
    response.writeHead(503).end('The journal has already closed.');
    return;
  }
  track(receive(request, response));
  if (process.env.MOBILE_EVIDENCE_TEST_TRACE) console.log('EVIDENCE_RECEIVING');
});
server.listen(Number(process.env.MOBILE_EVIDENCE_PORT ?? 8090), '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log(`EVIDENCE_PORT=${address.port}`);
});
const finish = async (response, completedResponse = response ? completed(response) : null) => {
  // Do not acknowledge the final request until all earlier responses have finished their writes.
  server.close();
  server.closeIdleConnections();
  try {
    await Promise.all([...active]);
    const missing = expected.filter(
      (read) => !served.some((row) => matches(read, row) && row.status === read.status),
    );
    const extra = served.filter((row) => !allowed(row));
    const manifest = {
      evidenceKind: 'hosted-expo-development-navigation-fixture',
      evidenceVersion: 1,
      expectedSha256: createHash('sha256').update(readFileSync(EXPECTED)).digest('hex'),
      requests: served,
      missing,
      failures: extra,
    };
    writeFileSync(resolve(dirname(OUTPUT), 'requests.json'), JSON.stringify(manifest, null, 2));
    if (failed || missing.length || extra.length) {
      throw new Error(
        `Evidence is incomplete: ${missing.length} missing reads, ${extra.length} unexpected statuses, invalid journal: ${failed}.`,
      );
    }
    if (response) {
      response.writeHead(204, { Connection: 'close' }).end();
      await completedResponse;
      if (failed) throw new Error('The final evidence response was interrupted.');
    }
  } finally {
    // Drain can leave a formerly active connection idle. Every outcome closes it, including errors.
    server.close();
    server.closeIdleConnections();
  }
};
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    server.close();
    server.closeAllConnections();
  });
if (process.env.MOBILE_EVIDENCE_LIST_ONLY)
  void finish().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
