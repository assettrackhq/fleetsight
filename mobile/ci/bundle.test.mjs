// Run with node --test. These use Expo's default signed Release packaging, including Hermes bytecode.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const mobile = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundlePaths = ['./fixture-entry', './fixtures', './navigation.fixture'];
const fixturePayload = [
  'Fixture evidence accepts only',
  'Evidence Reader',
  'fs_session=fixture-session',
  '__routlyFixture',
  'http://127.0.0.1:8090/request',
];

test('only the named fixture production bundle carries its payload', { timeout: 240000 }, () => {
  for (const named of [false, true]) {
    const output = mkdtempSync(join(tmpdir(), 'routly-export-evidence-'));
    try {
      execFileSync(
        process.execPath,
        [
          join(mobile, 'node_modules/@expo/cli/bin/cli'),
          'export',
          '--platform',
          'ios',
          '--output-dir',
          output,
        ],
        {
          cwd: mobile,
          env: {
            ...process.env,
            EXPO_PUBLIC_MOBILE_FIXTURE: named ? 'navigation' : '',
            EXPO_PUBLIC_ROUTLY_URL: named ? 'http://routly-fixture.invalid' : '',
          },
          stdio: 'pipe',
        },
      );
      const directory = join(output, '_expo/static/js/ios');
      const bundles = readdirSync(directory).filter((file) => file.endsWith('.hbc'));
      assert.equal(bundles.length, 1);
      const bundle = readFileSync(join(directory, bundles[0])).toString('utf8');
      for (const marker of bundlePaths) {
        if (!named) assert.equal(bundle.includes(marker), false, `ordinary graph: ${marker}`);
      }
      for (const marker of fixturePayload) {
        assert.equal(
          bundle.includes(marker),
          named,
          `${named ? 'fixture' : 'ordinary'}: ${marker}`,
        );
      }
    } finally {
      rmSync(output, { force: true, recursive: true });
    }
  }
});
