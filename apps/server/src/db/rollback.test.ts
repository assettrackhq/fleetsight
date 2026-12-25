// Runs the rollback commands of docs/04-deploy.md as an operator pastes them, with a `docker` that
// records its arguments, keeps one file per database and can fail one command. The restore itself
// needs a real Postgres.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const guide = readFileSync(new URL('../../../../docs/04-deploy.md', import.meta.url), 'utf8');
const section = /## Roll back\n[\s\S]*?(?=\n## )/.exec(guide)?.[0] ?? '';
const blocks = [...section.matchAll(/```sh\n([\s\S]*?)```/g)].map((match) => match[1] ?? '');
const [block = '', removeKept = '', list = '', restart = '', finish = '', swapBack = ''] = blocks;
const dump = /^DUMP=(\S+)$/m.exec(block)?.[1] ?? '';

// `up -d` writes down which version starts on which data.
const DOCKER = `#!/bin/sh
printf '%s\\n' "$*" >> calls
case "$*" in *"$FAILS"*) exit 1 ;; esac
case "$*" in
*'count(*)'*) ls dbs | grep -cx routly_before_rollback || true ;;
*'SELECT datname'*)
	for db in $(ls dbs); do
		[ "$db" = routly_before_rollback ] && echo "$db|$(cat stamp)" || echo "$db|"
	done
	;;
*dropdb*) for name; do :; done; rm -f "dbs/$name" ;;
*createdb*) : > dbs/routly_rollback ;;
*pg_restore*) echo older > dbs/routly_rollback ;;
*RENAME*)
	printf '%s\\n' "$*" | grep -o 'ALTER DATABASE [a-z_]* RENAME TO [a-z_]*' |
		while read -r _ _ from _ _ to; do
			[ ! -e "dbs/$to" ] && mv "dbs/$from" "dbs/$to" || exit 1
		done
	printf '%s\\n' "$*" | sed -n "s/.*IS '\\(swapped [^']*\\)'.*/\\1/p" > stamp
	;;
'compose up -d') echo "$TAG on $(cat dbs/routly)" > started ;;
esac
`;

function install() {
  const dir = mkdtempSync(join(tmpdir(), 'routly-rollback-'));
  writeFileSync(join(dir, 'docker'), DOCKER, { mode: 0o755 });
  writeFileSync(join(dir, dump), '');
  mkdirSync(join(dir, 'dbs'));
  writeFileSync(join(dir, 'dbs/routly'), 'newer\n');
  const run = (script: string, tag: string, fails = 'no such command') =>
    spawnSync('sh', ['-c', script], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAILS: fails, TAG: tag },
      encoding: 'utf8',
    });
  return {
    run,
    calls: () => readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n'),
    started: () => readFileSync(join(dir, 'started'), 'utf8').trim(),
    has: (name: string) => existsSync(join(dir, 'dbs', name)),
    upgradeAgain: () => writeFileSync(join(dir, 'dbs/routly'), 'written since\n'),
    /// What the list says of the copy a swap keeps, or nothing when there is none.
    kept: () => /^routly_before_rollback\|.*$/m.exec(run(list, 'older').stdout)?.[0],
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function rollBack(fails: string) {
  const box = install();
  try {
    const { status } = box.run(block, 'older', fails);
    return { status, calls: box.calls() };
  } finally {
    box.remove();
  }
}

const RENAME = 'ALTER DATABASE routly RENAME';
const SWAPPED = /^routly_before_rollback\|swapped \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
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

const BEFORE_SWAP = [
  '--wait postgres',
  'count(*)',
  'pull',
  'stop',
  'dropdb',
  'createdb',
  'pg_restore',
  'RENAME',
];
const AFTER_SWAP = ['routly-app-role', 'up -d'];

it.each(BEFORE_SWAP)('returns to the newer version on its data after a failed %s', (step) => {
  const box = install();
  try {
    expect(box.run(block, 'older', step).status).not.toBe(0);
    expect(box.kept()).toBeUndefined();
    expect(box.run(restart, 'newer').status).toBe(0);
    expect(box.started()).toBe('newer on newer');
    expect(box.has('routly_rollback')).toBe(false);
  } finally {
    box.remove();
  }
});

// `up -d` alone would also match the start of Postgres, so the last step gets a name of its own.
it.each(AFTER_SWAP)('goes either way after a failed %s', (step) => {
  for (const way of ['finish', 'return']) {
    const box = install();
    try {
      const script = step === 'up -d' ? block.replace(/up -d\n\)/, 'up -d --broken\n)') : block;
      expect(box.run(script, 'older', step === 'up -d' ? '--broken' : step).status).not.toBe(0);
      expect(box.kept()).toMatch(SWAPPED);
      if (way === 'finish') {
        expect(box.run(finish, 'older').status).toBe(0);
        expect(box.started()).toBe('older on older');
        expect(box.has('routly_before_rollback')).toBe(true);
      } else {
        expect(box.run(swapBack, 'older').status).toBe(0);
        expect(box.kept()).toBeUndefined();
        expect(box.run(restart, 'newer').status).toBe(0);
        expect(box.started()).toBe('newer on newer');
        expect(box.has('routly_rollback')).toBe(false);
      }
    } finally {
      box.remove();
    }
  }
});

it.each(['--wait postgres', 'count(*)', 'no such command'])(
  'returns to the newer version beside the copy of an earlier rollback after a failed %s',
  (step) => {
    const box = install();
    try {
      expect(box.run(block, 'older').status).toBe(0);
      const earlier = box.kept();
      expect(earlier).toMatch(SWAPPED);
      box.upgradeAgain();
      expect(box.run(block, 'older', step).status).not.toBe(0);
      expect(box.kept()).toBe(earlier);
      expect(box.run(restart, 'newer').status).toBe(0);
      expect(box.started()).toBe('newer on written since');
      expect(box.has('routly_before_rollback')).toBe(true);
    } finally {
      box.remove();
    }
  },
);

it('changes nothing while the copy of an earlier rollback is there', () => {
  const box = install();
  try {
    expect(box.run(block, 'older').status).toBe(0);
    const before = box.calls().length;
    const again = box.run(block, 'older');
    expect(again.status).not.toBe(0);
    expect(again.stderr).toContain('routly_before_rollback exists');
    expect(box.calls().slice(before)).toHaveLength(2);
    expect(box.run(removeKept, 'older').status).toBe(0);
    expect(box.run(block, 'older').status).toBe(0);
  } finally {
    box.remove();
  }
});
