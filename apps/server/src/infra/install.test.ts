// Runs deploy/install.sh in a folder of its own, against this checkout's deploy files and a `docker`
// that only records its arguments. `id` answers as root, which the script insists on.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const deploy = fileURLToPath(new URL('../../../../deploy', import.meta.url));

let dir: string;
function useDocker(cases: string) {
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$FS_DIR/calls"
case "$*" in
${cases}
esac
`,
    { mode: 0o755 },
  );
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'routly-install-'));
  useDocker('*"ps --status running"*) echo postgres ;;');
  writeFileSync(join(dir, 'id'), '#!/bin/sh\necho 0\n', { mode: 0o755 });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/// What the installer left: its exit status, what it printed, the `.env` and the docker calls.
function install(env?: string) {
  if (env !== undefined) writeFileSync(join(dir, '.env'), env);
  const { status, stdout, stderr } = spawnSync('sh', [join(deploy, 'install.sh')], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      FS_DIR: dir,
      FS_RAW: `file://${deploy}`,
      FS_VERSION: 'v9.8.7',
    },
    encoding: 'utf8',
  });
  const read = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '';
  return { status, said: stdout + stderr, env: read('.env'), calls: read('calls').split('\n') };
}

const BEFORE = "FS_DOMAIN='f.example.com'\nFS_DB_APP_PASSWORD='app'\nFS_TAG='0.1.0'\n";
const AFTER = "FS_DOMAIN='f.example.com'\nFS_DB_APP_PASSWORD='app'\n";
const TAGS = "FS_TAG='9.8.7'\nFS_GATEWAY_TAG='9.8.7'\n";

it.each([
  ['with', '\n'],
  ['without', ''],
])('keeps the last setting of an .env %s a final newline', (_, end) => {
  const { status, said, env } = install(`${BEFORE}FS_S3_SECRET=abc${end}`);
  expect(status, said).toBe(0);
  expect(env).toBe(`${AFTER}FS_S3_SECRET=abc\n${TAGS}`);
});

it('starts a stopped Postgres and dumps it before the server starts', () => {
  useDocker(`*"ps --status running"*) ;;
*"up -d --wait postgres"*) ;;
*"exec -T postgres pg_dump"*) printf 'dump' ;;`);
  const { status, said, calls } = install(BEFORE);
  expect(status, said).toBe(0);
  const dumps = readdirSync(dir).filter((name) => /^routly-pre-upgrade-.*\.dump$/.test(name));
  expect(dumps).toHaveLength(1);
  const dumpFile = dumps[0];
  if (dumpFile === undefined) throw new Error('no pre-upgrade dump was written');
  expect(readFileSync(join(dir, dumpFile), 'utf8')).toBe('dump');
  const startPostgres = calls.indexOf('compose up -d --wait postgres');
  const dump = calls.findIndex((call) => call.startsWith('compose exec -T postgres pg_dump'));
  const startServer = calls.indexOf('compose up -d');
  expect(startPostgres).toBeGreaterThanOrEqual(0);
  expect(dump).toBeGreaterThan(startPostgres);
  expect(startServer).toBeGreaterThan(dump);
  expect(said).toContain('Pre-upgrade dump complete');
});

it('warns and continues when Postgres cannot start for the dump', () => {
  useDocker(`*"ps --status running"*) ;;
*"up -d --wait postgres"*)
	if [ ! -f "$FS_DIR/start-failed" ]; then
		: > "$FS_DIR/start-failed"
		echo 'cannot start postgres' >&2
		exit 1
	fi
	;;
*"exec -T postgres pg_dump"*) printf 'dump' ;;`);
  const { status, said, calls } = install(BEFORE);
  expect(status, said).toBe(0);
  expect(said).toContain('WARNING: the pre-upgrade dump failed; continuing without it.');
  expect(calls).toContain('compose pull');
  expect(calls.filter((call) => call === 'compose up -d --wait postgres')).toHaveLength(2);
  expect(readdirSync(dir).filter((name) => name.startsWith('routly-pre-upgrade-'))).toEqual([]);
});

it('prints the FTP user and port the .env configures', () => {
  const { status, said } = install(`${BEFORE}FS_FTP_USER='fleetcam'\nFS_FTP_PORT='2121'\n`);
  expect(status, said).toBe(0);
  expect(said).toContain('ftp user    fleetcam');
  expect(said).toContain('ftp port    2121');
});

it('prints the default FTP user and port when .env sets neither', () => {
  const { status, said } = install(BEFORE);
  expect(status, said).toBe(0);
  expect(said).toContain('ftp user    routly');
  expect(said).toContain('ftp port    8821');
});
