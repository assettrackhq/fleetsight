// Runs the rollback commands of docs/04-deploy.md as an operator pastes them, with a `docker` that
// only records its arguments and can fail one command. The restore itself needs a real Postgres.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const guide = readFileSync(new URL('../../../../docs/04-deploy.md', import.meta.url), 'utf8');
const block = /## Roll back\n[\s\S]*?```sh\n([\s\S]*?)```/.exec(guide)?.[1] ?? '';
const dump = /^DUMP=(\S+)$/m.exec(block)?.[1] ?? '';

const DOCKER = `#!/bin/sh
printf '%s\\n' "$*" >> calls
case "$*" in *"$FAILS"*) exit 1 ;; esac
`;

function rollBack(fails: string) {
  const dir = mkdtempSync(join(tmpdir(), 'routly-rollback-'));
  try {
    writeFileSync(join(dir, 'docker'), DOCKER, { mode: 0o755 });
    writeFileSync(join(dir, dump), '');
    const { status } = spawnSync('sh', ['-c', block], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAILS: fails },
    });
    return { status, calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const RENAME = 'ALTER DATABASE routly RENAME';
const at = (calls: string[], what: string) => calls.findIndex((call) => call.includes(what));

it.each(['pull', 'createdb', 'pg_restore'])(
  'stops at a failed %s with the live database untouched',
  (step) => {
    const { status, calls } = rollBack(step);
    expect(status).not.toBe(0);
    expect(calls.at(-1)).toContain(step);
    expect(calls.filter((call) => /-d routly( |$)| routly$/.test(call))).toEqual([]);
    expect(at(calls, RENAME)).toBe(-1);
  },
);

it('swaps the databases after the restore and starts the older version last', () => {
  const { status, calls } = rollBack('no such command');
  expect(status).toBe(0);
  expect(at(calls, 'pg_restore')).toBeGreaterThan(-1);
  expect(at(calls, RENAME)).toBeGreaterThan(at(calls, 'pg_restore'));
  expect(at(calls, 'routly-app-role')).toBeGreaterThan(at(calls, RENAME));
  expect(calls.at(-1)).toBe('compose up -d');
});
