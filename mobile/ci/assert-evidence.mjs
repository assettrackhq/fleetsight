// Validate and compose the retained record of one hosted navigation run. It is not a device or a
// visual-regression attestation: the later theme/orientation and pushed-route matrix has its own gate.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { inspectPng } from './evidence-png.mjs';

const root = resolve(import.meta.dirname, '../..');
const directory = resolve(process.env.IOS_EVIDENCE_DIR ?? '');
if (!process.env.IOS_EVIDENCE_DIR) throw new Error('IOS_EVIDENCE_DIR is required.');
const hash = (data) => createHash('sha256').update(data).digest('hex');
function file(at, wanted) {
  const paths = readdirSync(at).flatMap((name) => {
    const path = join(at, name);
    return statSync(path).isDirectory() ? file(path, wanted) : name === wanted ? [path] : [];
  });
  if (paths.length !== 1) throw new Error(`Expected exactly one ${wanted}; found ${paths.length}.`);
  return paths[0];
}
const flow = readFileSync(join(root, 'mobile/ci/navigation.yaml'), 'utf8');
const names = [...flow.matchAll(/takeScreenshot:\s*([\w-]+)/g)].map((match) => `${match[1]}.png`);
names.push('final-screen.png');
const images = names.map((name) => {
  const path = file(directory, name);
  const data = readFileSync(path);
  return { name, ...inspectPng(data), sha256: hash(data), bytes: data.length };
});
const runtimeFile = join(directory, 'runtime.txt');
const runtime = readFileSync(runtimeFile, 'utf8');
if (!runtime.includes('Xcode')) throw new Error('Host/Xcode provenance is missing.');
const results = readFileSync(join(directory, 'results.xml'), 'utf8');
const tests = [...results.matchAll(/<testsuite\b[^>]*\btests="(\d+)"[^>]*>/g)].reduce(
  (sum, [, count]) => sum + Number(count),
  0,
);
if (!results.includes('<testsuite') || tests < 1 || /(?:failures|errors)="[1-9]/.test(results)) {
  throw new Error('The retained native UI result is missing or failed.');
}
const journal = JSON.parse(readFileSync(join(directory, 'requests.json'), 'utf8'));
if (journal.evidenceKind !== 'hosted-expo-development-navigation-fixture') {
  throw new Error('The requests were not collected from the named fixture mode.');
}
if (journal.missing.length || journal.failures.length)
  throw new Error('The request journal is incomplete.');
const expectedFile = resolve(process.env.MOBILE_EVIDENCE_EXPECTED ?? '');
if (
  !process.env.MOBILE_EVIDENCE_EXPECTED ||
  journal.expectedSha256 !== hash(readFileSync(expectedFile))
) {
  throw new Error("The journal does not match this source revision's typed fixture reads.");
}
const expected = JSON.parse(readFileSync(expectedFile, 'utf8'));
for (const read of expected) {
  const query = JSON.stringify(read.query);
  if (
    !journal.requests.some(
      (row) =>
        row.status === read.status &&
        row.method === read.method &&
        row.path === read.path &&
        JSON.stringify(row.query) === query,
    )
  ) {
    throw new Error(`Expected read was not observed: ${read.method} ${read.path}`);
  }
}
// The journalled cold start itself proves the form was required and the resulting cookie worked.
const at = (method, path, status) =>
  journal.requests.findIndex(
    (row) => row.method === method && row.path === path && row.status === status,
  );
const cold = at('GET', '/v1/auth/me', 401);
const signed = at('POST', '/v1/auth/sign-in', 200);
const restored = journal.requests.findIndex(
  (row, index) =>
    index > signed && row.method === 'GET' && row.path === '/v1/auth/me' && row.status === 200,
);
if (cold < 0 || signed <= cold || restored <= signed) {
  throw new Error(
    'The cold launch did not prove its 401, sign-in and authenticated session order.',
  );
}
for (const field of ['method', 'path', 'query', 'status']) {
  for (const request of journal.requests)
    if (!Object.hasOwn(request, field)) throw new Error('Malformed journal.');
}
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
if (
  !/^[\da-f]{40}$/.test(commit) ||
  (process.env.GITHUB_SHA && commit !== process.env.GITHUB_SHA)
) {
  throw new Error('Evidence cannot name the exact hosted source commit.');
}
const source = execFileSync('git', ['status', '--porcelain'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
if (source) throw new Error(`Evidence is only composed from a clean source checkout:\n${source}`);
const manifest = {
  schema: 'routly.mobile.hosted-navigation.v1',
  commit,
  transport: { mode: 'navigation', origin: 'http://routly-fixture.invalid', realApiServer: false },
  scope:
    'Fleet, Events, Find, Videos and More roots, plus Tachograph due list, filters, vehicle and driver details, an empty install and the final screen; simulator only',
  dependencies: {
    'packages/contract/openapi.json': {
      sha256: hash(readFileSync(join(root, 'packages/contract/openapi.json'))),
    },
    'mobile/package-lock.json': {
      sha256: hash(readFileSync(join(root, 'mobile/package-lock.json'))),
    },
    'mobile/src/api/schema.ts': {
      sha256: hash(readFileSync(join(root, 'mobile/src/api/schema.ts'))),
    },
    'mobile/src/api/navigation.fixture.ts': {
      sha256: hash(readFileSync(join(root, 'mobile/src/api/navigation.fixture.ts'))),
    },
    'mobile/src/api/tacho.fixture.ts': {
      sha256: hash(readFileSync(join(root, 'mobile/src/api/tacho.fixture.ts'))),
    },
    'mobile/ci/navigation.yaml': { sha256: hash(flow) },
  },
  runtime: relative(directory, runtimeFile),
  uiTests: tests,
  requests: journal,
  screenshots: images,
};
writeFileSync(join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `Validated ${images.length} nonblank frames, ${tests} UI assertions and ${expected.length} fixture reads at ${commit}.`,
);
