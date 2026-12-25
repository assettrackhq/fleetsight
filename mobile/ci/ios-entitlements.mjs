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

/**
 * Simulator signing leaves the outer code-signature entitlement dictionary empty.
 * The linked executable carries the substituted runtime dictionary instead.
 */
export function assertSimulatorEntitlements(app, run = execFileSync) {
  const output = run('otool', ['-X', '-s', '__TEXT', '__entitlements', `${app}/Routly`], {
    encoding: 'utf8',
  });
  const plist = output.toString();
  assert.ok(
    /^<\?xml[\s\S]*<plist[ >]/.test(plist.trim()),
    'The executable has no XML entitlements.',
  );
  return assertKeychainEntitlements(plist);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.ok(process.argv[2], 'Provide the Routly.app built for the simulator.');
  assertSimulatorEntitlements(process.argv[2]);
}
