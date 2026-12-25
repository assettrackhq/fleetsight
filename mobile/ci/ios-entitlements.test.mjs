import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertKeychainEntitlements,
  assertSimulatorEntitlements,
  decodeOtoolSection,
} from './ios-entitlements.mjs';

const valid = (prefix = 'V86687CW7Z') => `<?xml version="1.0" encoding="UTF-8"?>
<plist><dict>
  <key>application-identifier</key><string>${prefix}.app.routly.mobile</string>
  <key>keychain-access-groups</key><array><string>${prefix}.app.routly.mobile</string></array>
</dict></plist>`;

const dump = (xml, arm64 = false) => {
  const hex = Buffer.from(xml, 'utf8')
    .toString('hex')
    .padEnd(Math.ceil(xml.length / 4) * 8, '0');
  const words = hex.match(/.{8}/g);
  const contents = words.map((word) => (arm64 ? word.match(/../g).reverse().join('') : word));
  const prefix = arm64 ? '0000000100012000' : '0000000000001000';
  return `Contents of (__TEXT,__entitlements) section\n${prefix} ${contents.slice(0, 4).join(' ')}\n${contents.slice(4).join(' ')}`;
};

test('decodes byte-oriented and ARM64 otool section dumps, addresses and padding', () => {
  assert.equal(decodeOtoolSection(dump(valid())), valid());
  assert.equal(decodeOtoolSection(dump(valid(), true)), valid());
  assert.equal(decodeOtoolSection(dump(valid()).replace(/^Contents.*\n/, '')), valid());
});

test('rejects malformed otool words rather than interpreting arbitrary hex as XML', () => {
  for (const output of [
    'Contents of (__TEXT,__entitlements) section\n0000000000001000 3c3f78z1',
    'Contents of (__TEXT,__entitlements) section\n0000000000001000 6c207665',
    'Contents of (__TEXT,__entitlements) section\n0000000000001000 3c3f786d6c',
  ]) {
    assert.throws(() => decodeOtoolSection(output));
  }
});

test('the runtime executable supplies XML entitlements with the application-owned group', () => {
  let command;
  assert.doesNotThrow(() =>
    assertSimulatorEntitlements('/build/Routly.app', (file, args, options) => {
      command = { file, args, options };
      return dump(valid(), true);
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
    assert.throws(() => decodeOtoolSection(plist));
    assert.throws(() => assertSimulatorEntitlements('/build/Routly.app', () => dump(plist)));
  });
}

test('a failed native entitlement query is visible', () => {
  assert.throws(() =>
    assertSimulatorEntitlements('/build/Routly.app', () => {
      throw new Error('otool: cannot open executable');
    }),
  );
});
