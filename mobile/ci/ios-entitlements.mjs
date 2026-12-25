import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.ok(process.argv[2], 'Provide the entitlements plist emitted by codesign.');
  assertKeychainEntitlements(readFileSync(process.argv[2], 'utf8'));
}
