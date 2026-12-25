// Prove validation itself cannot silently green a missing fixture observation or a blank screenshot.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const directory = resolve(process.env.IOS_EVIDENCE_DIR ?? '');
if (!process.env.IOS_EVIDENCE_DIR) throw new Error('IOS_EVIDENCE_DIR is required.');
const scratch = mkdtempSync(join(dirname(directory), 'ios-negative-probes-'));

import { testPng } from './evidence-test-image.mjs';

function screenshot(at, wanted) {
  return readdirSync(at).flatMap((name) => {
    const path = join(at, name);
    return statSync(path).isDirectory() ? screenshot(path, wanted) : name === wanted ? [path] : [];
  })[0];
}
const proofs = [];
for (const kind of ['missing-fixture', 'blank-image']) {
  const path = join(scratch, kind);
  cpSync(directory, path, { recursive: true });
  if (kind === 'missing-fixture') {
    const journalFile = join(path, 'requests.json');
    const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
    const removed = journal.requests.findIndex((row) => row.path === '/v1/media');
    assert.notEqual(removed, -1, 'The positive run must include media evidence.');
    journal.requests.splice(removed, 1);
    writeFileSync(journalFile, JSON.stringify(journal));
  } else {
    writeFileSync(screenshot(path, '05-videos.png'), testPng());
  }
  const attempt = spawnSync(
    process.execPath,
    [resolve(import.meta.dirname, 'assert-evidence.mjs')],
    {
      encoding: 'utf8',
      env: { ...process.env, IOS_EVIDENCE_DIR: path },
    },
  );
  assert.equal(attempt.status, 1, `${kind} did not produce the expected validator failure.`);
  const message = `${attempt.stdout}${attempt.stderr}`;
  assert.match(
    message,
    kind === 'missing-fixture' ? /Expected read was not observed: GET \/v1\/media/ : /Blank/,
    `${kind} failed for another reason: ${message}`,
  );
  assert.doesNotMatch(message, /fixture-password|fs_session|fixture-session/);
  writeFileSync(join(directory, `${kind}-rejection.log`), message);
  proofs.push({ check: kind, rejected: true, validatorExit: attempt.status });
}
writeFileSync(join(directory, 'negative-validation.json'), `${JSON.stringify(proofs, null, 2)}\n`);
console.log('Both deliberate errors were rejected: missing fixture observation and blank image.');
