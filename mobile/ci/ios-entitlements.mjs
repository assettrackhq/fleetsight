import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const suffix = '.app.routly.mobile';
const textValue = (plist, key) =>
  plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`))?.[1];

/** A declared group is not enough: the signed app must have a substituted application prefix. */
export function assertKeychainEntitlements(plist) {
  const identifier = textValue(plist, 'application-identifier');
  assert.ok(identifier?.endsWith(suffix), 'The signed app needs its application-identifier.');
  assert.ok(!identifier.includes('$'), 'The application-identifier must be substituted by Xcode.');

  const group = plist.match(
    /<key>keychain-access-groups<\/key>\s*<array>\s*<string>([^<]+)<\/string>/,
  )?.[1];
  const prefix = identifier.slice(0, -suffix.length);
  assert.ok(prefix.length > 0, 'Xcode must substitute a non-empty application prefix.');
  assert.equal(group, identifier);
  assert.ok(group?.endsWith(suffix), 'The signed app needs its own keychain-access-group.');
}

/** `otool -X` prints hexadecimal words, not the section's XML. */
export function decodeOtoolSection(output) {
  const lines = output
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (/^Routly(?: \(architecture [^)]+\))?:$/.test(lines[0])) lines.shift();
  if (/^Contents of \(__TEXT,__entitlements\) section:?$/.test(lines[0])) lines.shift();
  assert.ok(lines.length > 0, 'The executable has no entitlement-section data.');
  const words = lines.flatMap((line) => {
    const columns = line.split(/\s+/);
    assert.ok(
      columns.every((column) => /^[\da-f]+$/i.test(column)),
      'Invalid otool hexadecimal data.',
    );
    if (columns.length > 1 && /^[\da-f]{16}$/.test(columns[0])) return columns.slice(1);
    return columns;
  });
  assert.ok(
    words.length > 0 && words.every((word) => /^[\da-f]{2}([\da-f]{6})?$/i.test(word)),
    'Invalid otool hexadecimal words.',
  );
  // ARM64 reverses whole little-endian words, but emits trailing bytes in place.
  const arm64 = words[0] === '6d783f3c';
  assert.ok(arm64 || words.join('').startsWith('3c3f786d'), 'The entitlement section is not XML.');
  const hex = words
    .map((word) => (arm64 && word.length === 8 ? word.match(/../g).reverse().join('') : word))
    .join('');
  return Buffer.from(hex, 'hex').toString('utf8').replace(/\0+$/, '');
}

/** The linked executable carries the substituted runtime entitlement dictionary. */
export function assertSimulatorEntitlements(app, run = execFileSync) {
  const output = run('otool', ['-X', '-s', '__TEXT', '__entitlements', `${app}/Routly`], {
    encoding: 'utf8',
  });
  const plist = decodeOtoolSection(output.toString());
  assert.ok(
    /^<\?xml[\s\S]*<plist[ >]/.test(plist.trim()),
    'The executable has no XML entitlements.',
  );
  assertKeychainEntitlements(plist);
  return plist;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.ok(process.argv[2], 'Provide the Routly.app built for the simulator.');
  process.stdout.write(assertSimulatorEntitlements(process.argv[2]));
}
