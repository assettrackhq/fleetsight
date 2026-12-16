// Everything an installer changes to rebrand or point the app at their own install.
import type { ExpoConfig } from 'expo/config';

const name = process.env.EXPO_PUBLIC_APP_NAME ?? 'FleetSight';

const config: ExpoConfig = {
  name,
  slug: 'fleetsight-mobile',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'fleetsight',
  userInterfaceStyle: 'automatic',
  ios: {
    icon: {
      light: './assets/icon.png',
      dark: './assets/icon-dark.png',
      tinted: './assets/icon-tinted.png',
    },
    bundleIdentifier: 'app.fleetsight.mobile',
    supportsTablet: true,
    appleTeamId: process.env.EXPO_APPLE_TEAM_ID ?? 'V86687CW7Z',
    // The app only speaks HTTPS and keeps the session in the keychain: standard encryption.
    // MapLibre links CoreLocation, so App Store Connect asks for a location purpose string even
    // though the app never requests the location.
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSLocationWhenInUseUsageDescription:
        'FleetSight does not use your location. The map library it is built on requires this description.',
    },
  },
  android: {
    package: 'app.fleetsight.mobile',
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
};

export default config;
