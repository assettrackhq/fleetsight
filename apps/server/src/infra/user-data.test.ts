// Runs the user-data block of docs/04-deploy.md as cloud-init does, without a terminal, against
// this checkout's deploy files and a `docker` that only records its arguments. `id` answers as
// root, which the installer insists on, and `curl` answers its downloads from this checkout.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const deploy = fileURLToPath(new URL('../../../../deploy', import.meta.url));
const guide = readFileSync(join(deploy, '../docs/04-deploy.md'), 'utf8');
const userData = /```sh\n(#!\/bin\/sh\n[\s\S]*?)```/.exec(guide)?.[1] ?? '';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'routly-user-data-'));
  writeFileSync(join(dir, 'id'), '#!/bin/sh\necho 0\n', { mode: 0o755 });
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$FS_DIR/calls"
case "$*" in *"ps --status running"*) echo postgres ;; esac
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(dir, 'curl'),
    `#!/bin/sh
while [ $# -gt 0 ]; do
	case $1 in
	-o) to=$2; shift 2 ;;
	https://*) from=$1; shift ;;
	*) shift ;;
	esac
done
cp "${deploy}/\${from##*/}" "$to"
`,
    { mode: 0o755 },
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('installs from the guide user-data with nobody to answer', () => {
  expect(userData, 'docs/04-deploy.md has no #!/bin/sh user-data block').not.toBe('');
  const { status, stdout, stderr } = spawnSync(
    'sh',
    ['-c', userData.replaceAll('/root/', `${dir}/`)],
    {
      env: { PATH: `${dir}:${process.env.PATH}`, FS_DIR: dir },
      encoding: 'utf8',
    },
  );
  expect(status, stdout + stderr).toBe(0);
  const env = readFileSync(join(dir, '.env'), 'utf8');
  expect(env).toContain("FS_DOMAIN='fleet.example.com'\nFS_ACME_EMAIL='you@example.com'\n");
});

it('points the operator to the domain prerequisite and the cloud-init log', () => {
  expect(guide).toMatch(/domain[\s\S]{0,200}?before\s+the\s+certificate/i);
  expect(guide).toContain('/var/log/cloud-init-output.log');
});
