// Everything an installer changes to rebrand or point the app at their own install.
import { readFileSync } from 'node:fs';
import type { ExpoConfig } from 'expo/config';

const name = process.env.EXPO_PUBLIC_APP_NAME ?? 'Routly';

const config: ExpoConfig = {
  name,
  slug: 'routly-mobile',
  version: '0.2.2',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'routly',
  userInterfaceStyle: 'automatic',
  ios: {
    icon: {
      light: './assets/icon.png',
      dark: './assets/icon-dark.png',
      tinted: './assets/icon-tinted.png',
    },
    bundleIdentifier: 'app.routly.mobile',
    supportsTablet: true,
    appleTeamId: process.env.EXPO_APPLE_TEAM_ID ?? 'V86687CW7Z',
    // SecureStore must have a real, owned access group: this app's default group keeps install
    // and session values private even when a simulator cannot sign with a development identity.
    entitlements: {
      'keychain-access-groups': ['$(AppIdentifierPrefix)app.routly.mobile'],
    },
    // The app only speaks HTTPS and keeps the session in the keychain: standard encryption.
    // MapLibre links CoreLocation, so App Store Connect asks for a location purpose string even
    // though the app never requests the location.
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSLocationWhenInUseUsageDescription:
        'Routly does not use your location. The map library it is built on requires this description.',
    },
  },
  android: {
    package: 'app.routly.mobile',
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-video',
    [
      '@maplibre/maplibre-react-native',
      // MapLibre reads CARTO's styles over plain HTTPS and needs no key; the plugin only links
      // the native SDK.
      {},
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  // The actual checked-in NOTICE reaches the packaged About screen, not a second legal text.
  extra: { legalNotice: readFileSync(new URL('NOTICE', import.meta.url), 'utf8') },
};

export default config;
