# FleetSight Mobile

A phone client for a [FleetSight Core](../README.md) install: the fleet on a map, one vehicle's day,
and the events the cameras filed — six screens, each answering a question somebody asks while
walking. The console stays the desk tool.

`SPEC.md` is what to build and in what order. `ARCHITECTURE.md` is where the code goes.
`AGENTS.md` is how to work in here.

## Licence

Apache-2.0 — see `LICENSE` and `NOTICE`. The rest of this repository is AGPL-3.0-or-later. The
mobile client is licensed separately so it can be published on the App Store and Google Play, whose
terms conflict with the GPL family's, and so that an installer may rebrand and ship it. Code is
never copied across that boundary; the one thing that crosses is the wire description, which is
Apache-2.0 on both sides and crosses by generation (`ARCHITECTURE.md` §3).

## Stack, and why each piece

| Piece                                                                                          | Version | Why this one                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `expo`                                                                                         | 58.1.1  | The native projects are generated from `app.config.ts`, not committed — `.gitignore` here already refuses `ios/` and `android/`. One file says what the app is called and which native modules it needs, and `npx expo prebuild` writes the Xcode and Gradle projects from it. Bare React Native would put two native build systems in the repository for a self-hoster to maintain. |
| `react-native`                                                                                 | 0.88.1  | What Expo 58 ships. The New Architecture is the only one in this version; maplibre and expo-video are both New-Architecture modules.                                                                                                                                                                                                                                                 |
| `react`                                                                                        | 19.3.1  | What this React Native uses.                                                                                                                                                                                                                                                                                                                                                         |
| **Expo prebuild, not Expo Go**                                                                 | —       | The map is a native module, so Expo Go cannot load it. The app runs as a development build: `npx expo prebuild` once, then `npx expo run:ios`. That is the cost of a real map, and it is the only reason the managed workflow is not enough.                                                                                                                                         |
| `expo-router`                                                                                  | 58.0.34 | File-based routes over React Navigation, which is what a native stack has to be. The alternative is wiring React Navigation by hand for six screens and keeping a navigator file in sync with a folder; the router removes the second copy. A deep link into one event or one unit then costs nothing.                                                                               |
| `@maplibre/maplibre-react-native`                                                              | 11.5.2  | MIT, and the same engine the console runs: MapLibre GL Native reads the same style JSON as `maplibre-gl` on the web, so CARTO's positron and dark-matter styles work unchanged — no API key, no tile bill, no account. `react-native-maps` would mean Apple Maps and Google Maps, a key, a per-view bill and a different style language for the same dots.                           |
| `expo-video`                                                                                   | 58.0.14 | The current Expo player; `expo-av` is retired. Clip bytes come from the install over HTTP with Range support, and this player takes a source with its own headers, which is what carrying the session cookie to AVPlayer needs.                                                                                                                                                      |
| `expo-secure-store`                                                                            | 58.0.3  | The install's URL and the session go in the Keychain and the Android keystore, not in `AsyncStorage` where any backup reads them.                                                                                                                                                                                                                                                    |
| `react-native-safe-area-context` 5.11.1, `react-native-screens` 4.30.1, `expo-linking` 58.0.17 | —       | Peers of the router and the map, not choices. gesture-handler, reanimated and worklets are optional peers of expo-router and are left out: nothing here uses a gesture-handler gesture, and the three of them together were 38% of the JS bundle.                                                                                                                                    |
| **No UI kit**                                                                                  | —       | The console has no UI kit either: it has tokens and a dozen primitives. A phone app with six screens needs about the same, in `src/ui/`, and a kit would bring a second theme system to keep in step with `src/theme/tokens.ts`.                                                                                                                                                     |
| **No data library**                                                                            | —       | Every read here is a GET that either polls on an interval or does not. `src/api/hooks.ts` is the console's `useLoad`/`useSend` pair expressed for React Native — about eighty lines, including the rule that a poll keeps the last answer so the map does not blink. React Query would be a larger dependency than the thing it replaces.                                            |
| **No state manager**                                                                           | —       | There is one piece of shared state, the session, and it is a context. Nothing else outlives a screen.                                                                                                                                                                                                                                                                                |
| **No i18n, no analytics, no crash reporter**                                                   | —       | The app talks to the install it is pointed at and to CARTO's tile CDN. Nothing else leaves the phone.                                                                                                                                                                                                                                                                                |

## Running it

```sh
cd mobile
npm install --legacy-peer-deps
npm run contract:types          # postinstall already ran this; here for a contract change
npx expo prebuild --platform ios
LANG=en_US.UTF-8 npx expo run:ios --device "Agent Slim"
```

`--legacy-peer-deps` is not optional: this directory is on TypeScript 7, which no tool in the tree
declares as a peer yet, and npm's peer resolution backtracks on it until it hangs rather than
failing. `LANG` is CocoaPods', not Expo's: `pod install` normalises the project path as Unicode and
aborts on an ASCII-8BIT locale.

`npm start` alone is not enough: the map is native, so the app needs a development build on the
simulator or the device, not Expo Go.

It is not part of the repository's pnpm workspace on purpose: a self-hoster installing the server
and console does not download React Native. Use `npm` in here, and do not add `mobile/` to
`../pnpm-workspace.yaml`.

Against a real install, sign in with the install's URL, your console email and password. The app
asks for a TOTP code when the account has two-step verification on.

## Configuring it for your fleet

| Variable                     | What it does                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_FLEETSIGHT_URL` | Prefills the server URL on the sign-in screen. Unset means the user types one.                |
| `EXPO_PUBLIC_APP_NAME`       | The name under the icon.                                                                      |
| `EXPO_PUBLIC_FS_*`           | Any threshold in `src/config/limits.ts` — the poll interval, the page size, the track window. |

The icon, splash image, bundle identifier and Android package are the other fields of
`app.config.ts`. Replace `assets/icon.png` and `assets/splash.png` with your own and build.

## What it needs from the server

Nothing that is not already there. Auth is the console's session cookie: React Native keeps cookies
per origin, so the JSON reads need no header of the app's own. Clip playback hands the cookie to the
player explicitly, because AVPlayer and ExoPlayer do not share `fetch`'s cookie jar on every
platform. If that turns out to fail on a platform, the fix is a bearer-token route on the server
(`POST /v1/auth/token`) — reported, not written here: the server is outside this directory.
