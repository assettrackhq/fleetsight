# SPEC.md — mobile/

What this app is, screen by screen, and the order to build it in. `README.md` says why the stack is
what it is; `ARCHITECTURE.md` says where code goes; `AGENTS.md` says how to behave while writing it.

## 1. The product

A phone client for one Routly Core install: where the fleet is now, what one vehicle has been
doing, what the cameras filed, and the clip of a moment somebody is asking about. Four tabs, each
answering a question somebody asks while walking.

| Screen   | The question it answers                                                                       |
| -------- | --------------------------------------------------------------------------------------------- |
| Sign in  | Which install, and who am I.                                                                  |
| Fleet    | Where is everything, and what is moving: a grid of cameras, live, or a map.                   |
| Unit     | What is this vehicle doing; its live view, its route, its settings.                           |
| Track    | Where has it been today, trip by trip.                                                        |
| Events   | What did the cameras flag, by day, and what still needs a decision.                           |
| Event    | What happened: the footage per camera, the speed, the review, the export.                     |
| Find     | Who passed this place around this time, and the clip of it.                                   |
| Videos   | What was saved, what is still coming off an SD card, what is shared.                          |
| Account  | Who is signed in, your name, password, email, units, appearance, alarm level and signing out. |
| Recovery | A forgotten password or a new sign-in address, by mailed link.                                |

A long press on a vehicle or an event opens its menu (live, route, find; or a review state), the
way a long press does everywhere on iOS.

A track link may carry a local `YYYY-MM-DD` day and a live link its camera channel. Both screens restore those parameters, write later choices back to the URL, and safely fall back to today or the first available channel. `/drivers`, `/tacho` and `/account` remain valid aliases of the canonical More destinations; they do not expose extra tabs.

## 2. Not in this app

Deliberately absent, and not a first milestone:

- Reports and dashboards. They are a page of numbers on a desk; a phone is the wrong size for them.
- User admin, key management, rules and geofences: the console's work.
- Push notifications, widgets, Live Activities, offline writes, background location, analytics,
  crash reporting.
- A UI kit, a data-fetching library, a state manager, an i18n framework.

## 3. The stack

Fixed, and justified one by one in `README.md`. Adding to it is a decision, not an implementation
detail: ask, with the one line of code the package would replace.

| Package                                                                  | Why                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expo` + `expo-router`                                                   | The native project is generated, not committed.                                                                                                                                                                                                                                                                                                                                                         |
| `react-native`, `react`                                                  | The platform.                                                                                                                                                                                                                                                                                                                                                                                           |
| `@maplibre/maplibre-react-native`                                        | The same engine and the same keyless tiles as the console.                                                                                                                                                                                                                                                                                                                                              |
| `expo-video`                                                             | Clip playback with Range requests and headers.                                                                                                                                                                                                                                                                                                                                                          |
| `expo-secure-store`                                                      | The install's URL and the session, in the Keychain.                                                                                                                                                                                                                                                                                                                                                     |
| `react-native-safe-area-context`, `react-native-screens`, `expo-linking` | expo-router's and maplibre's own peers; expo-router's router resolves expo-linking at startup. gesture-handler, reanimated and worklets are optional peers of expo-router: navigation here is the native stack, nothing declares a gesture-handler gesture, and the three weighed 38% of the JS bundle.                                                                                                 |
| `expo-haptics`                                                           | The Taptic Engine, which is how iOS answers a tap: a selection tick when a row opens a screen, a success or error pattern when the install takes or refuses a write. There is no way to ask for one without a native module, and the alternative is an app where a write that failed looks exactly like one that worked. `src/lib/feel.ts` is the only caller, and every call swallows its own refusal. |
| `typescript`, `@types/*`                                                 | Type-check only; the repository's Biome lints this directory.                                                                                                                                                                                                                                                                                                                                           |

## 4. The contract

Every wire shape comes from `../packages/contract/openapi.json` through
`scripts/contract-types.mjs`, which emits `src/api/schema.ts`. That file is generated on install,
not committed, and `npm run contract:check` fails when it no longer matches the contract. No request body, answer or
enum is written out by hand anywhere in this directory. `ARCHITECTURE.md` §3 says how the generator
works and why it is hand-written rather than `openapi-typescript` or Hey API.

## 5. Auth as the server actually does it

The server has no bearer-token route. `POST /v1/auth/sign-in` answers either `{ twoFactor: true }`
or the signed-in user, and sets an HttpOnly cookie `fs_session`. The cookie value is kept in
`expo-secure-store` with `WHEN_UNLOCKED`, not in React Native's cookie jar. Every request uses
`credentials: 'omit'` and carries the cookie as an explicit `Cookie` header, so signing out can
really remove it on every platform. The install address must use HTTPS outside a development build.

`expo-video` likewise receives that explicit header rather than relying on AVPlayer, NSURLSession
or Android to share a cookie store with `fetch`. Signing out first asks `POST /v1/auth/sign-out`;
if that request cannot complete, its install and cookie stay in secure storage for a later attempt.
A later 401 on an ordinary read ends the local session, while other refusals do not. Own-account
writes (profile, password, email, measurement and appearance) report a 401 as a form refusal and
leave the session in place, since a wrong current password must not sign the phone out. Recovery
and email-confirmation calls carry no cookie; their link token is the proof. Password, code and
token fields are secure and cleared after every send, and no screen logs or stores them. The role
shown on Account comes from `me.role`; the app never changes it. The server keeps no session list,
so the app shows none. No `POST /v1/auth/token`, bearer token, API-key sign-in or CSRF mechanism
is invented here.

## 6. Build order

1. `package.json`, `tsconfig.json`, `app.config.ts`, `npm install`.
2. `scripts/contract-types.mjs` and `src/api/schema.ts`.
3. `src/config/limits.ts`, `src/theme/`, `src/ui/` — the primitives every screen needs.
4. `src/api/client.ts`, `src/api/session.tsx`, `src/api/hooks.ts`.
5. Sign in, including the two-factor step.
6. Fleet: the list, then the map over it.
7. Unit, then Track.
8. Events, then Event with its clip.
9. `npx expo prebuild --platform ios`, run on the simulator, screenshot every screen.

## 7. The gates

```sh
npm run contract:check   # the generated types still match the contract
npm run type-check
npm run lint             # the repository's Biome, from the root config
npm test                 # Vitest over src/**/*.test.ts, in Node: no simulator, no rendering
npx expo prebuild --platform ios && npx expo run:ios --device "Agent Slim"
```

The repository's own gates must stay green too: `pnpm check`, `pnpm -r type-check`, `pnpm -r test`,
`pnpm --filter @routly/web build`.
