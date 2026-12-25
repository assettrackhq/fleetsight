import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(here, '../..');
const mobile = resolve(root, 'mobile');
const run = (command, args, cwd = here) =>
  execFileSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: process.env,
  });
// Other repository tests may run on a node stand that does not need the standalone app installed.
// This contract check installs the same lockfile-pinned toolchain when that is the case.
if (!existsSync(resolve(mobile, 'node_modules/.bin/tsc'))) {
  run('npm', ['ci', '--ignore-scripts'], mobile);
}
run(process.execPath, ['mobile/scripts/contract-types.mjs', 'mobile/src/api/schema.ts'], root);
process.env.MOBILE_FIXTURE_MODULE = resolve(
  execFileSync(process.execPath, ['scripts/mobile-fixtures.mjs'], {
    cwd: here,
    encoding: 'utf8',
  }).trim(),
);
const args = process.argv.slice(2);
if (!args.some((arg) => arg.startsWith('--maxWorkers'))) args.push('--maxWorkers=2');
run(resolve(here, 'node_modules/.bin/vitest'), ['run', ...args]);
