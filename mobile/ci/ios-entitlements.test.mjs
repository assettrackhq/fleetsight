import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertKeychainEntitlements, assertSimulatorEntitlements } from './ios-entitlements.mjs';

const valid = (prefix = 'V86687CW7Z') => `<?xml version="1.0" encoding="UTF-8"?>
<plist><dict>
  <key>application-identifier</key><string>${prefix}.app.routly.mobile</string>
  <key>keychain-access-groups</key><array><string>${prefix}.app.routly.mobile</string></array>
</dict></plist>`;

test('the runtime executable supplies XML entitlements with the application-owned group', () => {
  let command;
  assert.doesNotThrow(() =>
    assertSimulatorEntitlements('/build/Routly.app', (file, args, options) => {
      command = { file, args, options };
      return valid();
    }),
  );
  assert.deepEqual(command, {
    file: 'otool',
    args: ['-X', '-s', '__TEXT', '__entitlements', '/build/Routly.app/Routly'],
    options: { encoding: 'utf8' },
  });
});

test('the installed app has a substituted application prefix in both keychain identifiers', () => {
  assert.doesNotThrow(() => assertKeychainEntitlements(valid()));
  assert.doesNotThrow(() => assertKeychainEntitlements(valid('OTHER-TEAM123')));
});

for (const [label, plist] of [
  ['empty entitlements', '<?xml version="1.0"?><plist><dict /></plist>'],
  ['unsigned executable output', ''],
  ['malformed executable output', 'not an XML property list'],
  ['an empty application prefix', valid('')],
  [
    'an unexpanded prefix',
    '<key>application-identifier</key><string>$(AppIdentifierPrefix)app.routly.mobile</string>',
  ],
  [
    'an application without its own Keychain group',
    '<key>application-identifier</key><string>V86687CW7Z.app.routly.mobile</string>',
  ],
  [
    'a Keychain group outside the application identity',
    valid().replace(
      '<key>keychain-access-groups</key><array><string>V86687CW7Z',
      '<key>keychain-access-groups</key><array><string>ANOTHERAPP1',
    ),
  ],
]) {
  test(label, () => {
    assert.throws(() => assertKeychainEntitlements(plist));
    assert.throws(() => assertSimulatorEntitlements('/build/Routly.app', () => plist));
  });
}

test('a failed native entitlement query is visible', () => {
  assert.throws(() =>
    assertSimulatorEntitlements('/build/Routly.app', () => {
      throw new Error('otool: cannot open executable');
    }),
  );
});
