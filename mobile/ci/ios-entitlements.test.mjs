import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertKeychainEntitlements } from './ios-entitlements.mjs';

const valid = (prefix = 'V86687CW7Z') => `<?xml version="1.0" encoding="UTF-8"?>
<plist><dict>
  <key>application-identifier</key><string>${prefix}.app.routly.mobile</string>
  <key>keychain-access-groups</key><array><string>${prefix}.app.routly.mobile</string></array>
</dict></plist>`;

test('the installed app has a substituted application prefix in both keychain identifiers', () => {
  assert.doesNotThrow(() => assertKeychainEntitlements(valid()));
  assert.doesNotThrow(() => assertKeychainEntitlements(valid('OTHER-TEAM123')));
});

for (const [label, plist] of [
  ['unsigned simulator output', '<?xml version="1.0"?><plist><dict /></plist>'],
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
  test(label, () => assert.throws(() => assertKeychainEntitlements(plist)));
}
