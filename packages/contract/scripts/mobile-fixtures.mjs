// Build the app's explicit evidence transport for contract validation, without adding mobile to the
// workspace or importing it from production code. Its imported wire types were generated from our
// OpenAPI description and are erased here; the runtime Zod route schemas check the actual records.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../../..');
const out = mkdtempSync(resolve(tmpdir(), 'routly-mobile-fixtures-'));
execFileSync('npm', ['run', 'type-check', '--silent'], {
  cwd: resolve(root, 'mobile'),
  stdio: 'inherit',
  env: process.env,
});
const tsx = createRequire(import.meta.url).resolve('tsx', {
  paths: [resolve(root, 'packages/contract')],
});
const { build } = createRequire(tsx)('esbuild');
const outfile = join(out, 'fixture.mjs');
await build({
  entryPoints: [resolve(root, 'mobile/src/api/navigation.fixture.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'warning',
});
const { navigationReads, navigationWrites, requestPath } = await import(pathToFileURL(outfile));
const request = (method, path, query = [], status = 200) => ({
  method,
  path,
  query: [...query].sort(([a], [b]) => a.localeCompare(b)),
  status,
});
const expected = [
  // A cold native launch must ask for credentials; its successful session is a separate proof.
  request('GET', '/v1/auth/me', [], 401),
  request('POST', '/v1/auth/sign-in'),
  // Only the reads the hosted navigation flow performs. Screen-only reads answer in fixture mode
  // but stay out of this journal, or the evidence run fails on reads it never makes.
  ...navigationReads.map((read) => request('GET', requestPath(read), read.query)),
  ...navigationWrites.map((write) => request(write.method, write.path, [], write.status)),
];
writeFileSync(
  resolve(process.argv[2] ?? join(out, 'expected.json')),
  JSON.stringify(expected, null, 2),
);
process.stdout.write(outfile);
