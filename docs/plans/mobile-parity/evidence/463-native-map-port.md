# #463 — native map port decision (ADR and pure-port slice)

**Status: partial. Keep #463 open.** This record selects the adapter already in the app and defines
its typed port. It does not claim native, accessibility, visual, offline, or resource acceptance.
The inspected source baseline is `1539dafc2f2bc4010720c3ad23897273a9f5047b`; the implementation is
the head of the linked pull request. No simulator, emulator, physical phone, map tile request from a
phone, screen reader, or performance probe ran for this record.

## Decision

Keep the existing **`@maplibre/maplibre-react-native` 11.5.2** adapter and the existing CARTO style
URLs. This is not a greenfield SDK selection: the dependency is exact in `mobile/package.json`, is
in the closed stack in `mobile/SPEC.md` §3, and already renders Fleet, Track, Find and zone geometry.
The pull request adds no runtime or development dependency and changes no provider, SDK, key, or
tile source.

The MapLibre choice remains conditional on the platform and provider gates below. In particular,
source inspection and a reachable style URL are not permission to ship a particular tile service.

## Inspected identity and licence evidence

Evidence was inspected on 25 December 2026 after `npm ci` from the committed lockfile.

| Item                    | Inspected evidence                                                                                                       | Limit                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| React Native binding    | `11.5.2`; `mobile/package.json`, `mobile/package-lock.json`, installed `package.json`                                    | Version and API compatibility only, not a native build                            |
| Binding licence         | Installed `LICENSE.md` and package metadata: MIT; retain its MapLibre and Mapbox copyright/permission notices            | Does not license map data or CARTO service use                                    |
| iOS native engine       | Installed `MapLibreReactNative.podspec`: exact default `6.31.0`, from MapLibre's native distribution                     | No Xcode build or iOS binary inspected                                            |
| Android native engine   | Installed `android/gradle.properties` and `build.gradle`: `13.6.1`, OpenGL variant, minimum SDK 24                       | No Gradle build, device coverage, or alternative renderer result                  |
| Adapter capabilities    | Installed declarations expose rendered-feature queries, cluster expansion/leaves, fit bounds and map-load failure events | Declared API is not proof that a gesture, tile failure, or event works on a phone |
| Existing fallback style | `mobile/src/map/style.ts` and `style.test.ts`: hosted evidence can use a local theme-coloured background with no sources | This is not an offline basemap, tile cache, or offline-start result               |

Native and transitive licence notices must be included by the eventual application packaging process.
That packaging inventory was not run here, so this record does not assert that every native notice is
already present in a shipped binary.

## Basemap, attribution, terms and privacy

The normal styles remain:

- light: `https://basemaps.cartocdn.com/gl/positron-gl-style/style.json`;
- dark: `https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json`.

Both style documents were fetched from the Linux development host on 25 December 2026. Their source
attribution is **© OpenStreetMap contributors, © CARTO**, with links to the OpenStreetMap copyright
page and CARTO. `Frame` leaves the native attribution control enabled and places it bottom-left;
`logo={false}` controls the MapLibre logo, not that attribution control. Visibility, expansion,
contrast, and reachability of those links remain unmeasured on both phone platforms.

The [CARTO basemap page](https://carto.com/basemaps/) and
[Basemap Terms](https://carto.com/legal/basemap-terms/), marked last updated 29 September 2026, were
also inspected. The published terms describe free use with a CARTO-issued API key, monthly fair-use
limits, request-data processing, and attribution. They restrict bulk extraction, server-side caching,
and end-device caching beyond 30 days. The app's current keyless URLs and old comments describing
unqualified keyless/no-bill use therefore do **not** establish current terms compliance. A rollout
owner must accept the applicable terms and supply an approved provider/key configuration, or record
a different authorized decision, before production reliance. That external decision is not silently
made by this ADR. No legal approval is inferred from HTTP 200 responses.

Map requests disclose network request metadata to the basemap provider. Fleet coordinates and track
GeoJSON are supplied to the native renderer; this review found no app code sending those application
GeoJSON objects to CARTO as an API payload. Actual native request logs and cache contents remain a
#459 probe. No offline tile package or indefinite offline-map promise is authorized.

## Port boundary

`mobile/src/map/port.ts` is dependency-free at runtime. Its type-only SDK imports describe the app's
map vocabulary without loading MapLibre in Node tests:

- typed point-marker collections and the existing native clustering setting;
- opaque marker selection and a discriminated cluster/marker/miss press result;
- empty-safe bounds and a one-shot camera-fit gate;
- a route line and a replay cursor containing an exact returned coordinate and timestamp;
- existing zone GeoJSON shapes;
- a `ready`, `no-position`, `offline`, or `tile-failure` sum, with only an exact last position or
  `null`, so an absent fix never becomes `0,0`.

The existing `Frame`, `FleetMap`, `TrackMap`, and `ZoneLayer` consume these types and pure adapters.
There is no parallel feature-screen map and no Fleet, Find, replay, or zone editor. Replay supplies
its own clock and no-reading gaps; the port does not interpolate positions. Feature screens retain
responsibility for visible offline/tile-failure fallbacks and accessible text. The state union does
not pretend that the current adapter already detects every network or tile failure.

Pure tests use fake feature-query events and a fake cluster-expansion source. They prove cluster hits
are not mistaken for member selection, exact marker IDs are selected, misses do nothing, bounds cover
all points, and refreshed data does not claim another automatic camera fit after a person has panned.
They do not execute native MapLibre code. Cluster-member listing belongs to #482 using the installed
`getClusterLeaves` API; it is not fabricated from `point_count` here.

## Platform evidence matrix

Every cell below is intentionally **unmeasured**. The missing evidence is a repeatable #459 probe,
followed where named by the epic acceptance in #562. “300 units” is the fixture size to measure, not
a supported-capacity claim.

| Capability                                  | iOS                                                                                                                     | Android                                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Rendering                                   | **unmeasured** — physical iPhone model, OS, app build and retained light/dark captures                                  | **unmeasured** — physical Android model, OS, app build and retained light/dark captures |
| Pan, pinch, selection and cluster expansion | **unmeasured** — gesture steps, expected/actual camera and feature events on the named iPhone                           | **unmeasured** — the same gestures and logs on the named Android phone                  |
| Clustering, 300 generated units             | **unmeasured** — seeded fixture, frame-time samples and cluster/member outcomes                                         | **unmeasured** — the same fixture, frame-time samples and outcomes                      |
| Memory, 300 generated units                 | **unmeasured** — cold, fitted, clustered and expanded process-memory samples with methodology                           | **unmeasured** — the same samples and OS/build identity                                 |
| Offline start and failed tiles              | **unmeasured** — cold empty-cache and populated-cache runs, radios disabled, list/text fallback and failed-tile capture | **unmeasured** — the same separate cold/populated runs and captures                     |
| Attribution                                 | **unmeasured** — visible/expanded © OpenStreetMap contributors and © CARTO capture plus link activation                 | **unmeasured** — visible/expanded attribution capture plus link activation              |

No screenshot comparison is claimed. Open successor #660 must supply exact-head before/after images for
#458/#655's remaining hosted evidence: existing Fleet, unit, Track/event, and Find map presentations,
including the local-background hosted state. Those images prove layout only, not physical rendering
or accessibility.

## Downstream feature dispositions

A list-first decision preserves a usable path while the platform rows are unmeasured. It does not
remove an existing map or prevent a later passed platform from enabling the map path.

| Issue                 | Disposition under this ADR                                                                                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #469 Zones and visits | **Starts with list/text.** Shape, memberships and visits must remain readable without a map; add shape maps only with the platform evidence and captures.                                                                   |
| #477 Find             | **Starts with coordinate/town input and result list.** Preserve the current PlaceMap, but no-map place entry and VoiceOver operation are required acceptance.                                                               |
| #482 Fleet            | **Starts with the shared list/selection path.** Preserve the existing map and clusters; no-map selection, no-position counts and stale/offline text are required, and cluster expansion cannot be the only route to a unit. |
| #489 Replay           | **Starts with the track-point list.** The port accepts an exact replay cursor; gaps remain no-reading text, never an interpolated marker.                                                                                   |
| #491 Unit views       | **Starts with list/text cards.** Map cards reuse the port only where native evidence exists; unsupported or failed maps retain an accessible equivalent.                                                                    |
| #493 Zone authoring   | **Starts with typed coordinates on both platforms.** Map drawing waits for gesture evidence on each platform, as #493 specifies.                                                                                            |

## Remaining #463 acceptance and owners

1. **#459 / physical-device owner:** run every matrix row on named physical phones, record model, OS,
   exact app build, binding/native versions, sample/fixture, repeat steps and redacted artifacts.
   Include native request/cache inspection and provider/terms/key approval. A blocked row names the
   missing resource and remains blocked, never a pass by source reading.
2. **#660 hosted evidence (the open remainder of #458/#655) and each feature owner:** produce
   exact-head before/after and fallback captures at the required route, state, theme, orientation and
   runtime. #482 supplies the seeded 300-unit workload; #469/#477/#482/#489/#491/#493 supply their
   accessible non-map equivalents.
3. **#562 acceptance (#503–#506 folded into the epic):** verify VoiceOver and TalkBack tasks, largest
   text, reduced motion, gestures, memory/frame times, offline/tile failure and UAT on physical
   phones. These cannot be closed by this pure-port pull request.

Accordingly, this pull request delivers the ADR decision, the pure typed port, integration into the
existing map components, and fake-event/camera tests. It does not complete the visual, native,
accessibility, offline, provider-compliance, or full cluster-membership acceptance of #463.

## Alternatives rejected

- **Select a second native SDK/provider:** rejected. MapLibre is already installed and used; another
  SDK adds provider, styling, licence and maintenance divergence without new device evidence.
- **Apple Maps/Google Maps through `react-native-maps`:** rejected for this slice. It changes native
  providers and the style model and may introduce key/billing/terms obligations; it does not reuse
  the current CARTO styles or MapLibre layers.
- **Mapbox-native or hosted commercial SDK:** rejected. It is a second SDK/provider with separate
  credentials and terms, not an answer to the current unmeasured behaviour.
- **WebView/web map:** rejected by the native-screen requirement and shared mobile rules.
- **A new generic map component around every feature:** rejected. The pure port preserves existing
  rendering and leaves feature-specific list fallbacks and drawing behavior to their owning issues.
