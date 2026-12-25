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
const served = [];
let failed = false;
mkdirSync(dirname(OUTPUT), { recursive: true });
const server = createServer((request, response) => {
  if (request.url === '/finish' && request.method === 'POST') {
    response.writeHead(204, { Connection: 'close' }).end();
    try {
      finish();
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    }
    return;
  }
  if (request.url !== '/request' || request.method !== 'POST') {
    response.writeHead(404).end();
    return;
  }
  let text = '';
  request.setEncoding('utf8');
  request.on('data', (part) => {
    text += part;
    if (text.length > 4096) request.destroy();
  });
  request.on('end', () => {
    try {
      const row = JSON.parse(text);
      if (
        !isRequest(row) ||
        Object.keys(row).sort().join(',') !== 'method,path,query,status' ||
        (!expected.some((read) => matches(read, row)) && row.status === 200)
      )
        throw new Error('Not an allowed evidence read');
      served.push(row);
      appendFileSync(OUTPUT, `${JSON.stringify(row)}\n`);
      response.writeHead(204).end();
    } catch (error) {
      failed = true;
      response.writeHead(400, { 'Content-Type': 'text/plain' }).end(String(error));
    }
  });
});
server.listen(Number(process.env.MOBILE_EVIDENCE_PORT ?? 8090), '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log(`EVIDENCE_PORT=${address.port}`);
});
const finish = () => {
  // Every journal append above is synchronous; the close is deliberate evidence finalization.
  server.close();
  server.closeAllConnections();
  const missing = expected.filter(
    (read) => !served.some((row) => matches(read, row) && row.status === 200),
  );
  const extra = served.filter((row) => row.status >= 400);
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
      `Evidence is incomplete: ${missing.length} missing reads, ${extra.length} refusals, invalid journal: ${failed}.`,
    );
  }
};
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close());
if (process.env.MOBILE_EVIDENCE_LIST_ONLY) finish();
