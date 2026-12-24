// Runs deploy/install.sh in a folder of its own, against this checkout's deploy files and a `docker`
// that only records its arguments. `id` answers as root, which the script insists on.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const deploy = fileURLToPath(new URL('../../../../deploy', import.meta.url));

const DOCKER = `#!/bin/sh
printf '%s\\n' "$*" >> "$FS_DIR/calls"
case "$*" in *"ps --status running"*) echo postgres ;; esac
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'routly-install-'));
  writeFileSync(join(dir, 'docker'), DOCKER, { mode: 0o755 });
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
