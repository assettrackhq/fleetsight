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
    bundleIdentifier: 'app.fleetsight.mobile',
    supportsTablet: true,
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
