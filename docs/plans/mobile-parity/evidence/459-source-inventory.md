# #459 — iOS and Android platform probes: source feasibility and evidence gate

## Outcome

**Report only. No capability is certified on iOS or Android.**

This report was reproduced against branch `mobile/platform-probes-459`, source commit
`af3916408f5d3fa4de641c688e9e30d660ba73fd` (`2026-12-25T07:53:35+00:00`).
It commits evidence only. It adds no dependency, route, UI, generated native project or feature.
It does not close #459 or any issue that depends on it.

The inspected native baseline is Expo SDK **58.1.1**, React Native **0.88.1**, React **19.3.1**,
MapLibre **11.5.2** and expo-video **58.0.14**, as recorded in [package.json](../../../../mobile/package.json).
The reviewed source base was `git rev-list --left-right --count HEAD...origin/main` = `0 0` when inspected.

**#458 and #655 are OPEN pending merge prerequisites, not passed evidence.** #655's hosted
navigation/probe route and #458's route evidence/check aggregation must land before final device
evidence can be run through that route. This document supplies the source inventory and test matrix;
it does not run iOS/Android or imply that pending work has completed.

### Required disposition

- iOS capabilities: **BLOCKED (11/11)**; pass 0, fail 0, blocked 11.
- Android capabilities: **BLOCKED (11/11)**; pass 0, fail 0, blocked 11.
- Total physical capability rows: **BLOCKED (22/22)**. A source finding is not a runtime result.
- No emulator/simulator result, device model, OS build, backend version, app build identifier,
  physical screenshot, video, native log, PiP receipt or actual company-card trace was available.
- No device or provider was accessed; no Apple, Google, APNs, FCM, push or TachoSync sign-in occurred.
  No credential, cookie or push token is included here.
- Missing inputs are listed below with their supplier. An unproven row remains blocked; a missing
  SDK hook alone need not be called a confirmed product failure.
- Source-driven decoder, fallback, JSON transformation and desktop-browser work may proceed narrowly
  for the issues named below. Native row closure and every device claim still wait for the probes.

## Evidence identity and responsibilities

| ID  | What is missing                                                                                    | Who supplies / must do                                              | Rows it unblocks                                |
| --- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------- |
| R01 | One unmodified physical iPhone model, exact iOS build and source/app build identifier              | Mobile/device operator: provision the device and identify the build | MAP through RAW                                 |
| R02 | One unmodified physical Android model, exact Android/OS build and source/app build identifier      | Mobile/device operator and Android build owner                      | MAP through RAW                                 |
| R03 | Exact app/backend versions, fixture identifiers, independent video/screenshot and native logs      | #655 runner, then #458 evidence owner                               | Every gate; keep commit/build with each receipt |
| R04 | H264/H265 camera/batch samples, codec/profile details, PiP/background/Range protocols              | Camera operator, #483, #484 and #465 owners                         | FILE, LIVE, CLIP, PIP                           |
| R05 | File and document-provider test account/content paths, valid and invalid samples                   | #465/#494 owners and the relevant platform operator                 | FILE, DDD, RAW                                  |
| R06 | Public HTTPS install, app/site association hostnames, Android package/certificate details          | Server/site operator and #487 owner                                 | PASSKEY                                         |
| R07 | Physical iOS/Android authenticator and a test account whose password stays out of native UI        | Device operator and account owner; no credential in this report     | PASSKEY                                         |
| R08 | Untethered APNs/FCM/Expo lifecycle, exact provider build tokens held privately, locale fixtures    | Backend/build and device owners of #498                             | PUSH; no credentials requested here             |
| R09 | Company-card source executable/service, documented transport/messages, reader, card and PC/SC path | TachoSync/vendor integration owner and company's operator           | COMPANY                                         |
| R10 | Company-card trace (valid/invalid commands/disconnect), file handoff and retention evidence        | #497 owner with service/hardware operator                           | COMPANY                                         |
| R11 | Source-only fixture unit tests and explicit desktop-browser/list/paste fallbacks                   | #475/#476/#486/#487 component owners                                | Allows work, never device acceptance            |
| R12 | Code review of this source report, hosted probe route and frozen passing evidence                  | Native maintainers, #655/#458 in order                              | Gate, no assumed duration                       |

Device input is not generic "someone with a phone": every row records model, OS build and app commit.
For a blocked source build, #655 supplies the hosted runtime and unrelated provider sign-ins are not
appropriate workarounds. Capability owners must provide missing fixtures and documentation before
changing implementation solely from a simulator.

## Where claims may proceed

1. **Source inventory:** component boundaries, HTTP contracts, dependency/SDK metadata and checked-in
   decoders may be inspected. This supports "may proceed with named fallback", not physical success.
2. **Pure tests:** deterministic JSON/CSV/DDD conversion, native-message decoding, preset definitions
   and session/cookie unit tests may be added by their component owners. They remain processor tests.
3. **Browser-only proof:** #467 and #487 explicitly allow Chrome on macOS for browser scenarios.
   Those results may close their own browser lanes but do not become iOS/Android evidence.
4. **Hosted devices:** implement the #655 runtime against the natural on-screen coordinates, applet
   chat, lifecycle, PiP and log probes; merge it under #655, aggregate #458, then run R01/R02 forever
   rows. No source fallback promoted to physical pass.
5. **Hardware/provider rows:** STOP on company-card reader or push until R08-R10 supplies the service,
   build and receipt. No mobile-side mock, browser token or guessed API substitutes for it.

## Matrix: one row per platform and capability

Every result below was inspected at source above. Every "missing/provider" column is required to
change that particular row from blocked. These are repeatable test assignments, not observed results.

| Row         | Platform | Status  | Verified source fact                                                                     | Missing / must supply                                                                                             |
| ----------- | -------- | ------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| MAP         | iOS      | BLOCKED | #463: MapLibre layer/cluster/tap/render source; § maps                                   | R01,R03: pan/zoom/rotate, cold/warm load, physical FPS/viewport/contrast/cluster evidence                         |
| MAP         | Android  | BLOCKED | Same current MapLibre native surface; § maps                                             | R02,R03: equivalent cold/warm map, viewport continuity, elevation and pin/cluster evidence                        |
| FILE        | iOS      | BLOCKED | #465/#483/#494/#497/#500: no system file/document/save adapter; § file                   | R01,R03,R04,R05,R10: picker, byte inventory, Range, resume/cancel, exact cancel/reopen/protocol receipts          |
| FILE        | Android  | BLOCKED | Existing byte routes are HTTP responses, not phone persistence                           | R02,R03,R04,R05,R10: native picker/save access, exact file sizes/hash/lifecycle and media-player handoff          |
| LIVE        | iOS      | BLOCKED | #483/#484: manual open/stop/keepalive code; § live                                       | R01,R03,R04: actual recording/offline/slow card, background stop/wait/reconnect and chunk completion              |
| LIVE        | Android  | BLOCKED | Current `useLive` switches with foreground and focus, but real stop latency is untested  | R02,R03,R04: camera batches, playlist ranges, stopped channel response and policy for screen off                  |
| CLIP        | iOS      | BLOCKED | #484: expo-video player wired; § playback                                                | R01,R03,R04: H264/H265 sample identities, autoplay/error/idle/switch and transport-bar receipts                   |
| CLIP        | Android  | BLOCKED | Same installed player, with sample files but no device decode log                        | R02,R03,R04: dedicated H264/H265 playback, rotation and refusal receipts; generic MP4 is not proof                |
| PIP         | iOS      | BLOCKED | #484: clips allow PiP only for non-audio; live allows it only with controls; § PiP       | R01,R03,R04: native configuration, automatic/manual transition, containment and native pause/error logs           |
| PIP         | Android  | BLOCKED | No Android manifest/evidence is committed under current ignored native build output      | R02,R03,R04: generated manifest, SDK/runtime hooks, toggling/background evidence and maintainers' OS policy       |
| PASSKEY     | iOS      | BLOCKED | #487: browser WebAuthn options/verify and mobile session exist; no native passkey client | R01,R03,R06,R07: RP origin/app association, credential conversion, registered credential and relogin              |
| PASSKEY     | Android  | BLOCKED | Server uses browser RP ID/origin; user verification stays a server-checked input         | R02,R03,R06,R07: application ID association, origin adapter, physical authenticator and challenge replay tests    |
| ALERT_MSG   | iOS      | BLOCKED | #475/#476/#498: shared protocol decoding and virtual messages can proceed                | R01,R03,R05 plus #475 fixtures: exact messages, two distinct raw id forms and card/export content evidence        |
| ALERT_MSG   | Android  | BLOCKED | No proof that real decoders ran on a physical phone                                      | R02,R03,R05 plus #475/#476 fixtures: raw/canonical IDs, message text and private-frame evidence                   |
| COMPANY     | iOS      | BLOCKED | #497: `/v1/tacho/sync` links/imports services; § company card                            | R01,R03,R09,R10: external company-card reader/service hardware bridge and traces, never an APDU guess             |
| COMPANY     | Android  | BLOCKED | No PC/SC/WebUSB/APDU/reader bridge found in the checked-out mobile source                | R02,R03,R09,R10: vendor/driver/device inventory, attached card/reader, protocol transcript and failure cases      |
| DDD         | iOS      | BLOCKED | #494: typed list/upload/original APIs; § DDD                                             | R01,R03,R05: system document access, original bytes, unit/card assignment, SHA-256 and exception/partial states   |
| DDD         | Android  | BLOCKED | An original download URL alone neither chooses a document nor persists bytes             | R02,R03,R05: document provider identity/version, file destination, bytes/metadata and permission lifecycle        |
| DASH        | iOS      | BLOCKED | #474/#476: presets/aggregation/desktop UI sources may proceed; § dashboard               | R01,R03,R04: physical chart/search/start-up/preset/wall-clock workloads and missing-cell states                   |
| DASH        | Android  | BLOCKED | A browser desktop duration cannot prove an Android chart or energy load                  | R02,R03,R04: device FCP/aggregation grade, filtering, zoom, scan and off-screen/memory receipts                   |
| PUSH        | iOS      | BLOCKED | #498: browser Web Push VAPID subscription, no native client; § push                      | R01,R03,R08: APNs/Expo build/permission token, foreground/background/terminated tap and localised content         |
| PUSH        | Android  | BLOCKED | Current web subscription is not an FCM device installation and carries no alarm text     | R02,R03,R08: token/notification/access guards, cold-start/tap, revoked token, channel and localisation receipts   |
| EXPORT_DATA | iOS      | BLOCKED | #500: raw message API is not an arbitrary complete selected-range export; § raw          | R01,R03,R05: real scope/pagination/export URL, native id mapping, byte stream, disk/share and content checks      |
| EXPORT_DATA | Android  | BLOCKED | No complete multi-page range/diff proof, native file writer or declared export schema    | R02,R03,R05: two-unit fixture, message cardinality/timezone/duplicates, source/export comparison and file receipt |

The table is not a list of "the code should work": it is the complete iOS/Android blocking inventory.
All rows share the pending #655/#458 device-evidence route. Their suppliers and protocols cannot be
replaced by the mobile unit tests in § validation.

## Source inventory and gate dispositions

### Maps — #463 may proceed with named fallback

The actual tracked [map sources](../../../../mobile/src/map/index.ts) and [theme tokens](../../../../mobile/src/theme/tokens.ts)
were read at the base commit. No need to introduce another map provider was established.

- **Hits and identity:** `FleetMap` uses `GeoJSONSource` and native `Layer`s, not one view per point.
  Decorative/default reaches cluster circles, labels and dots. `queryRenderedFeatures` takes only
  `fleet-clusters` and `fleet-dots`: zone/halo/track layers cannot consume these taps. Selecting a dot
  returns its feature id; selecting a cluster calls expansion zoom then `easeTo`. `TrackMap` uses
  start=green, finish=red and pin=accent; a track pin should never be labelled as ride activity.
- **Identity source:** schema data supplies units/`position.longitude`/`latitude`, status and zones.
  Coordinate numbers are delivered from the existing server contract. No provider key is hardcoded.
- **Gestures/system:** current `Frame` wires `onPress`, refit/easeTo/fitBounds, dark-mode recreation,
  `initialViewState`, logo=false and a bottom-left attribution position. Runtime pinch, double-tap,
  fling, rotate/zoom, attribution drift and long-press latency remain OS probes, not TypeScript assertions.
- **Elevation:** base palette light card `#ffffff`, ground `#f2f2f7`; raised `LIFT` is
  `0 4px 12px rgba(0, 0, 0, 0.16)`. Dark card `#1c1c1e` is honoured as surface colour; black shadow
  contrast against the same dark card cannot be assumed. Base WCAG token swaps do not define a
  platform elevation/recolor treatment. `THUMB` exists too; its raw shadow formula alone cannot prove
  platform elevation.
- **Basemap:** CARTO `positron-gl-style`/`dark-matter-gl-style` HTTPS URLs are used for the app. The
  source sets no map API-key query requirement. Offline hosted fallback is explicitly opt-in
  `EXPO_PUBLIC_HOSTED_MAP_OFFLINE=true` and returns a source/layer background. It is not evidence of
  downloaded offline base tiles and must never waive real attribution or provider network behavior.
- **Rendering ownership:** `GeoJSONSource` manages feature update and deduped React memo rendering;
  native layers draw point/cluster lines and symbols. Real Android/iOS render phases, FPS/elevation
  object prop plumbing and whether a grouping tap closes an action menu remain for the #463 probes.
- **Named fallback / block:** declarative mobile list/table content may proceed, while #463 supplies
  direct MapLibre hit tests, foreground/hide/viewport evidence and captured frame/mask sources under
  matrix. Current source gives no offline package or 1,000/5,000-unit render result.

### Browser lane — #467 may proceed on macOS Chrome explicitly

- **Disposition: may proceed with named fallback: Chrome on macOS.** It is a fresh-text/old-row,
  dual-tab, window-close/expiry and replay/browser probe under #487, not a physical iOS/Android result.
  The device's own lock/passkey UI remains blocked, and #487's browser Chrome result does not hide that.
- Any decision for an alternate iOS/Android method requires source citations, exact OS behavior and
  physical device results first. Source protocol work may compare four frame cases, one duplicate and
  three expiry/forgetting paths without substituting a native keychain or Android association receipt.

### File, clip and raw-export handoff — #465 waits; #483/#484 use their own gates

- **Present surface:** existing expo-video `Clip` passes the explicit session header to the player.
  HTTP `GET /v1/media/{id}/file` supports ranges (200/206/416); `download=1` changes content
  disposition and permission. `mobile/src/media/share.ts` opens the system share sheet for a share
  metadata/URL flow, not proof of a locally saved original file.
- **Checked absent:** mobile package/config/source have no expo-file-system, expo-sharing,
  expo-document-picker or native stored-file abstraction. An untracked ignored native directory is
  not committed code. Current `GET /v1/clips` and any older separate clips URL are absent; #465
  must target the active media search/library contract rather than an imagined route.
- **Documents:** DDD/original byte responses and sensor CSV endpoints are for retrieval; importing
  JSON, photo, DDD or large raw records must be explicitly streamed/read through a standard provider.
- **Blocking fact:** HTTP ranges say little about requesting a stored original on an iPhone or
  Android, or about whether an external player rescues codec/container files. URL/CSR, bytes, UTF-8 vs
  binary, byte offset, errors, empty stream, retries, deletion and reopening all need native checks.
- **Disposition:** wait for #465 to define and implement the standard system picker/download/share
  adapter and disclose accepted sample extension/MIME limitations. Don't label metadata sharing as
  export. #483/#484 remain separate camera/playback gates and cannot be satisfied by a clip download.
- **Probe records:** original id/source length/Range status/filename/source-provider identity, app
  visible path/redacted URI, actual bytes/UTF-8 validity, SHA-256, player acceptance, way through
  foreground/background/resume/cancel/uninstall/logout and subsequent missing-session behavior.

### Live — #483 may proceed with a foreground-scale fallback

- [contract/live.ts](../../../../packages/contract/src/live.ts) defines start/stop/record/from and
  permissions. [gateway/live.go](../../../../gateway/internal/live/live.go) supports live while an SD
  completion approaches 100% without a forced reload, and `record.go` separates stop/cancel actions.
- Retrieval HTTP HLS serves `.m3u8`, `.m4s` and `.ts`, including range handling. Current live
  preparation uses codec-specific input, copies video with `-an`, selects fMP4 and tags H265 `hvc1`.
  PCM/G.711/ADPCM/G.726 camera audio must not be forwarded as if browser-compatible audio.
- [mobile/live.tsx](../../../../mobile/src/media/live.tsx) uses foreground/focus, start retries,
  keepalive, viewer-grace release and a late-open stray stop. Four logical sources (unit preview,
  grid/full screen and tile) are coordination problems, not a licence for four duplicate cameras.
- **Probe missing/provider:** the card operator supplies an actually offline unit, busy queue and
  current finish animation; #483 supplies chunked `10/20/40`, depot drive/overlay minutes, form of
  cancel/failed/retry and multi-minute stop result. Browser sampling is not device proof of storage.
- **Named fallback and its limit:** start foreground playback, stop on app background and explicitly
  wait/retry. Do not promise "true background play". Refusal, pause or a quiet tile must not be
  converted to playing/sensor receiving without a confirmed channel lease/lifecycle transition.

### Playback/PiP/background — #484 may proceed only with narrow fallback

- [mobile/player.tsx](../../../../mobile/src/media/player.tsx) sets `nativeControls`, fullscreen and
  manual `allowsPictureInPicture` for video clips. It does not set automatic-start or PiP CSS insets.
  Source grid/header `LiveView` uses controls=false, hence PiP=false; full-screen live permits PiP.
- [app.config.ts](../../../../mobile/app.config.ts) opts into plain `expo-video` plugin without an
  explicit PiP-support option. SDK metadata can expose more properties, but a property existence
  check is not an OS record. The #655 runner must pin the exact generated app and native manifest.
- **H265:** gateway tags H265 `hvc1` in fMP4 live; voice is dropped for transport compatibility.
  No `hvc1` in metadata alone establishes H265 player permission or private/HW decoding support.
- **Codec build independence:** review `record.go` for hand-over keyframe identity/discontinuity;
  record sample duration/timebase and refusals from the imperative streams. No new transcoder is
  being authorized here. Don't rebuild each segment or guess reordered B-frame PTS from wall-clock.
- **PiP defaults:** the #655 JavaScript/webview version may expose its own experimental defaults;
  **it cannot be used as release proof**. Its automatic-start policy and nondefault PiP insets need
  explicit containment tests/defaults. A full screen/container can be a PiP hint, not an in-app toggle.
- **Four-player probe:** first play the clip player, then live full-screen, unit preview and tile;
  repeat enter/exit/cancel. R01/R02 supplies native model-specific records for H264/H265, auth,
  idle/resume, headphone/speaker/audio and live stopping; blocked remains the default.
- **Named fallback:** pause, explicit no-format/no-background error and foreground-only video.
  Sense overlays do not justify apparent playback; simulated JSON coordinates or normalized UI
  room edges do not document what the player/graphic module gains from this capability.

### Trip import — #486 may proceed with named paste fallback

- Base contracts do not declare #486's prospective importer/staging/mapping and no mobile importer
  code exists at this base. The offer shape in #486 may drive its own small vertical change.
  Source epoch conversion and identity checks are not a provider/file protocol capture.
- Its input example `2026-11-03T20:51:54+07:00` correctly converts to
  `2026-11-03T13:51:54Z`, epoch **1793713914**. `#486` also contains a separate earlier year example;
  do not confuse them. Keep waypoints, country, plate and unit identity. Partial late responses
  must not be shown as accepted saved work.
- **May proceed:** manually pasted canonical JSON/CSV, checking `workItem.id`, native equivalent ids,
  timestamps, unknown fields, staging errors and repeated cancel/retry. This is an explicit fallback.
- **Still blocked:** file picker through #465, source/provider file identity/version, and the full
  iOS/Android transport/device samples. Keep must-read-vs-ignored fields visible in its contract.

### Passkeys — #487 browser fallback may proceed; native origins wait

- [PASSKEY_ROUTES](../../../../packages/contract/src/passkeys.ts) explicitly describes browser JSON
  discovery, credential creation and signing verification. This is useful browser WebAuthn coverage.
- [passkeySite.ts](../../../../apps/server/src/access/passkeySite.ts) selects console origin/host from
  configuration; [passkeySignIn.ts](../../../../apps/server/src/access/passkeySignIn.ts) supplies those
  as `expectedOrigin`/`expectedRPID`. Neither constructs an iOS app origin or Android APK asset origin.
- No hosted `apple-app-site-association`, `assetlinks.json`, `associatedDomains` or Android signing
  link was found in current server/contract/app source. A native client needs legitimately hosted
  association and compatible native fields/JSON -> credential request and result conversion; it is
  not enough simply to insert a plugin name. This is a missing integration contract, not a pass or
  a tested product failure on a real device.
- Defaults: a pending challenge lasts 5 minutes (`FS_PASSKEY_PENDING_MINUTES`), a person can hold 20
  (`FS_PASSKEYS_MOST`), and requested authentication uses userVerification=required. Authentication
  verification retains the UV result to hold the 2FA invariant; a second chance must not clear/lose code.
- Password cookie sign-in uses `{twoFactor:true}` in the current base, not an old dual-value field.
  Mobile `session.tsx` intentionally retains the `fs_session` value across navigation. Unit tests
  around retained cookie and expired credentials are not passkey/public-key/authenticator proof.
- iOS/Android native tests need both private and browser-supported execution: limited-webview and
  `com.apple.webbrowser` iOS modes, Android `appr` vs `browser` origins. Match actual OS rules before
  choosing library and RP extension; a browser-named verifier cannot certify an app association.
- **Named fallback:** #487 may implement/prove Chrome on macOS create/list/delete/sign/reload locally.
  iOS/Android require R06/R07 and known association reachability/registers/sign/cancel/revoke records.
- **Never in evidence:** a personal credential, password sealed in a native hidden webview, a fake
  public-key, or a tolerated expired/replayed challenge. A registration is a cookie lifecycle too.

### DDD — #494 waits for system picker/download/yield

- Current [contract/tacho.ts](../../../../packages/contract/src/tacho.ts) supplies file list/upload/
  detail/original bytes and metadata linking. This is not a native handoff. Requests authenticate
  through the user's session and perform no phone-local directory access, filename persistence or IO.
- A body of DDD bytes must retain its original extension/content despite invalid parser results; don't
  rename invalid files into acceptance. Later #494 decides exactly where its unit/driver assignments
  live and how stale/cooldown/failed states are retained.
- Standard test fixtures are checked in: gen1 DDD SHA-256 `f3130e19930c9ca151509b1ce13d7282fb7cf492a527502cf9b280c95e55f5c1`,
  gen2 `e804d3d9abfd20f6f69fe72cfe3d3efce6b9479c587fba668f145d9c6a7255e3`, VU gen1
  `62b0969083acc32e3a5ea01b3b442f9350d88ad864c15c481b4cc1b12e64d8d2`. These fixtures are not a
  valid/invalid company-card read or a real-driver/device file delivery claim.
- Provide an OS known test manifest with sizes/hash/binary vs text, provider id/version, cancel
  result/status and background repeated-start/cancel-then-reopen prevention. Keep provider content URI
  out of screenshots if it carries access tokens or personal paths.
- **Disposition: waits** on #465, sample/provider evidence R05 and real DDD file content upload/list/
  download/reimport assignment behavior. Reuse server parsing, never manufacture a valid `.ddd`.

### Company card — #497: NO mobile company-card reader bridge found

- Issue body directs me to the server's company-card route. The current [`/v1/tacho/sync`
route](../../../../apps/server/src/routes/tachoSync.ts) provides link/unlink/run/company discovery;
  [sync domain](../../../../apps/server/src/domain/tacho/sync.ts) imports existing remote driver/vehicle
  downloads as an archive. These are HTTP integration flows, not a PC/SC reader in the reviewer app.
- Searches of current mobile/server/server-contract source found no PC/SC, WebUSB, APDU,
  `READER_READY` protocol, company-card reader driver or hardware service manifest. A cookie/content
  result from TachoSync is not a reader attestation and a guessed company endpoint is not acceptable.
- **Missing/provider:** the company operator names the actual service executable, documentation,
  exact message/transport, reader/driver/card/industry protocol and PC/SC host, and supplies valid
  card read, refusal, disconnect and unlock behavior. These counters/examples need independent device
  traces and persistent negative outcomes, not a future claimed healthy result.
- **Disposition: waits** for R09/R10 and #465. Mobile is not a PC/SC USB/WebUSB host; it must call
  a documented service adapter or explicitly report not implemented. #497's pure tracking work may
  go ahead, but publishing DDD consistency, downloaded-file code or remote unit IDs is not a card read.

### Push — #498 waits: browser Push is not APNs/FCM

- [contract/push.ts](../../../../packages/contract/src/push.ts) supports browser `/key`,
  `/subscription` and `/latest`; [infra/push.ts](../../../../apps/server/src/infra/push.ts) is an explicit
  RFC8030/VAPID wake-up without an encrypted application payload. The console fetches `/latest`;
  current mobile has no native APNs/FCM payload subscription. It is not an encrypted native transport.
- No mobile notification plugin/import, permissions, channel setup, installation registration, native
  device-token field or client tap route exists at base. Public API requests cannot register an APNs/
  FCM token by turning it into a browser URL or forging a subscription. Other branch/dependency claims
  are outside this source report and do not waive these project gates.
- en/de/fr/pl content, named category/alert duration/edge/units/camera and "when instructed" video buttons
  must be reviewed against the component/server that owns message construction. Pure deciphering does
  not create native payload or tap behavior. Check `routly://cmdTemplates/video` not `alerts/export`.
- **Missing/provider:** an untethered device supplies exact build, platform token provider and app
  **Never store or print the token in this review.** Check permission, delivery and tap separately.
  #498 backend admits native push with target rights/plausibility/revocation, delivery choices, cold boot
  and cancellation states. No provider sign-in was attempted in this source pass.
- **Disposition: waits** on R08. A denied prompt, a tap on an unavailable file and missing permission
  must be useful honest errors, not fabricated foreground success or surrogate simulator screenshots.

## Repeatable later probes, not runs in this report

### Raw messages / alerts / dashboard — #475/#476 tests proceed; #500 waits

- [contract/telemetry.ts](../../../../packages/contract/src/telemetry.ts) raw messages return rows and
  `more`; it is not a complete selected-range export. [series domain](../../../../apps/server/src/domain/ingest/series.ts)
  reads per unit, applies server `messages` limits, returns old-first `messages` and `more`. Current route
  caps a read (install limits default 5,000) and does not paginate every 300 records one API call at a time.
- Current [contract/alerts.ts](../../../../packages/contract/src/alerts.ts) exposes alarm/card/firing
  surfaces, not a hidden `current?page=...&raw=true&export=1` route. Check live app server's actual
  version before choosing an export scope; #500 owns its end-to-end route/content/shape, not separate mock.
- **Export blocker:** #500 needs typed export route/schema with selected range, unit(s), native+virtual
  keys, service clock field, timezone, source-route/permission contract, exact row ordering/paging and
  UTF-8 output. A UX/export button or copy of JSON view does not already prove conformance on either OS.
- **#475 may proceed:** run fixed protocol frames and their native/canonical fields, inflation/canonical
  IDs and early/late alarms against actual shared decoders. Capture two raw distinct IDs that normalize
  to one key. Static cases do not establish hardware bytes, mobile notification text or connectivity.
- **#476 may proceed:** encode presets, build/lowGrade filter logic in source, reuse server data, and
  test desktop-browser preset/filter/zoom before iOS. This gate leaves physical FCP/aggregation and
  tab tenant access blocked for device evidence, not a compulsory 1.0 seconds claim.
- Source first, then #655: preserve cold-load, search/scan and chart response logs with unit/row/point
  counts and device model. Avoid a private altered run budget being invented as a feasible threshold.

## Repeatable later probes, not runs in this report

### Maps, elevation, and render

1. Freeze fixture identity, viewport coordinates, sim-free app/backend versions and initial map modes.
2. Cold/warm open, pan/pinch, double-tap, map tap cluster/dot and path start/end/pin; rotate iOS landscape
   / Android orientation within permission. Log selected ids, coordinate transformation and wrong-feature taps.
3. Preserve basemap attribution at each gesture and no-connection behavior. Distinguish deferred network
   basemap failure from actual fleet-layer unavailability. Offline blank host fallback is not provider proof.
4. Overlay/elevate layers in light/dark; use native screenshot plus color sample/mask for lifted shadows
   and dimmed selection. Token declared differences alone cannot report acceptance.
5. For #463/#476 performance, use source-labelled independent sample sizes; display report timings and
   skipped frames with device/OS/build, not a guaranteed "interactive" grade.

### Files, clips, live, PiP and company bytes

1. #465 creates provider/store/version manifest for test files; use exact sizes/bytes/hash with staging
   destination as a saved artifact. Exercise query-string tokens, no access, no space, partial/network
   failure, cancel and repeated same name; ensure safe component/content updates.
2. Test selected `Ranges`, tolerated/unsolicited ranges, Content-Type, disposition and end-of-stream;
   reopen from system file/player after app restart/logout and at known before/after-Range offsets.
3. H264/H265 codecs/sound/streams have separate per-device rows, including application-not-supported.
   Errors/extensions frame/font/timezone/stream plugin logs must identify an exact failure reason.
4. Live trace independent card/hook timestamps: open, viewer start, foreground closure, background with
   silent policy, re-enter/takeover/late response/stop. Remember extra sends are not duplicate cameras.
5. #655 defines automatic PiP and default insets for the hosted route. Exercise auto/manual/back-to-chat
   and `http[s] ... /chat/...` solely in its runtime. Never use web-only hook as native proof.

### Passing, pushing, signed-in access, company card

1. #487 stores no public-private challenge or cookie in the source report. Registration creates and uses
   a test-only authenticator with associated domain and known app origin, then revokes, expiry, replays,
   code+cancel and reloads. Browser fallback checked independently from platform native.
2. #498 uses explicit permissions, registered installation/app identity and real provider log. Exercise
   foreground/background/terminated/deep-link plus revoked/uninstalled/background revoked settings.
   No arbitrary HTTP URL field or missing server delivery implementation may be treated as native push.
3. Company card: named installed reader source -> documented command to host adapter -> reply/refusal.
   Transcript records firmware-driver versions, card type, allowed data bytes/hash length and timeline.
   Prove valid once, replay refusal, disconnect/unlock. TachoSync endpoint alone is unaccepted inference.
4. DDD retains bytes, invalid parser response and expected/not-known labels; #497 company unit auto-ID
   must never imply availability of local driver/card reader bytes.

### Raw export and alerts

1. Define actual export endpoint/contract/content types, raw and virtual native-id normalization,
   clock/timezone and legal filtering event placement. #500 supplies the issue's selected-unit/range.
2. Record producer message counts/id list before download, compare body on disk, hash/metadata and
   exact no-messages/no-more status to independent source retrieval; artifact needs provider identity.
3. A JSON/CSV failure must retain pending/error, not a false success based on button state.
4. #475/#476 shared-server tests run independently; published expected fields use type contracts and
   transport payload. Two distinct raw id spellings with one logged meaning must remain traceable.

## Compatibility decisions — no dependency added here

These names are evaluation candidates for their component owners, not acquired dependencies or evidence
of working native integrations. Versions are locked in base for existing libraries, Expo SDK 58 bundled
versions for Expo candidates, or read-only NPM metadata for `react-native-passkeys@0.4.2`.

| Candidate                         | Version / licence                                       | Existing code it replaces or missing code it would supply                                          | Disposition                                                                                      |
| --------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `@maplibre/maplibre-react-native` | 11.5.2, MIT                                             | Existing layer render/hit testing/camera, including palette sources                                | Retain for #463 probes; app-vs-library viewport/render phases still need measurement             |
| `expo-video`                      | 58.0.14, MIT; actual locked base version                | Existing player/player props; not a file store or SD-range implementation                          | Retain; investigate #484 automatic PiP/insets/native support with #655, no replacement claim     |
| `expo-file-system`                | SDK 58 bundled 58.0.16, MIT                             | No local file-storage abstraction currently; replacing opaque callers would add typed file adapter | Candidate for #465/#494/#497/#500; downloaded bytes/URI/hashes/permission must be tested         |
| `expo-sharing`                    | SDK 58 bundled 58.0.24, MIT                             | No local-byte share; existing `Share.share` URL flow stays distinct                                | Candidate for #465/#494/#500, not server share-link/permission validation replacement            |
| `expo-document-picker`            | SDK 58 bundled 58.0.5, MIT                              | No file picker current; paste is #486's explicit text fallback                                     | Candidate for #465-#494: test document provider identity, cancellation, copy/security scope      |
| `expo-notifications`              | SDK 58 bundled 58.1.11, MIT                             | No native permission/token/channel/handler in current mobile                                       | Candidate for #498 frontend only; native backend/provider contract R08 remains separate          |
| `react-native-passkeys`           | Registry 0.4.2, MIT; Expo >=53/RN >=0.71 peers metadata | No mobile native passkey adapter currently; replaces hypothetical hand-built JSON/native bridge    | Evaluate for #487 only after actual Android/iOS origin/association codebase contract is designed |

Pin and compatibility require frozen-lockfile diff plus native configuration review under #655, then
target-device version receipt. A package with MIT licence is recommended for **consideration**, not
silently authorized to insert here. Keep the repository's composition/library reuse rule.

## Validation performed on this report only

### Scoped commands and receipts

At source `af3916408f5d3fa4de641c688e9e30d660ba73fd`, using `~/.agents/bin/heavy-run` for validation:

| Command                                 | Result                                                             | What it can support                                        |
| --------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------- |
| `npm run contract:types` in `mobile`    | PASS; generated typed schema                                       | Current typed contract reading                             |
| `npm run contract:check` in `mobile`    | PASS; unchanged schema                                             | No claimed future routes are baked into this report        |
| `npm run type-check` in `mobile`        | PASS; clean                                                        | Current base compilation, unchanged by report              |
| `npm run lint` in `mobile`              | PASS; 143 files, 0 errors/warnings                                 | Static format/style/some types only                        |
| `npm test -- --maxWorkers=2`            | PASS after local locked Vite resolver workaround; 5 files/28 tests | Processor/API/pagination/map-style/session conditions only |
| `node scripts/doc-paths.mjs`            | PASS; documented paths exist                                       | Document hygiene, not platform evidence                    |
| `git diff --check` + tracked-blob audit | PASS on final evidence-only diff                                   | Only scoped report, no mobile/server/gateway code change   |

The locked `vitest@5.1.2` package declared a Vite peer absent from `mobile/package.json`. Initial
`npm test -- --maxWorkers=2` failed because `vite` was absent; a `NODE_PATH` retry failed ESM import.
The successful final run linked the existing root-lockfile `vite@8.4.2` into ignored
`mobile/node_modules`, with no package/lock/source diff. This environmental workaround is documented,
not hidden as a dependency change nor an upgrade of mobile tooling.

`ffprobe` was unavailable; no codec list was inferred from it. Only checked-in source annotations and
actual fixture SHA-256 are stated. No full web/server/e2e run was needed for this one-document scope.

### Platform evidence actually executed

| Platform       | Build record                                 | Simulator                                  | Device                               | Result                           |
| -------------- | -------------------------------------------- | ------------------------------------------ | ------------------------------------ | -------------------------------- |
| iOS            | No native build/device ID/runner             | Not run; excluded from capability evidence | No physical device, OS build or logs | BLOCKED, R01/R03                 |
| Android        | No native build/device ID/runner             | Not run; excluded from capability evidence | No physical device, OS build or logs | BLOCKED, R02/R03                 |
| Chrome browser | Not run; relevant only to #467/#487 fallback | N/A                                        | N/A                                  | Unmeasured separate browser lane |
| Company card   | No named reader/service build                | None allowed as proof                      | No reader/card/PCSC trace supplied   | BLOCKED, R09/R10                 |

A source check passes source acceptance only. The logged 28 unit tests are unmodified baseline tests
and were not rerun as evidence on a phone. Source-independent native hardware rows remain explicitly
blocked, and this report makes no guarantees about when R01-R12 will be supplied or evidence complete.

## Done-when coverage and publication

For #459 as a source/feasibility gate: inventory refs §§ maps-company; library/version/license/legacy
boundary § compatibility; current OpenAPI/contract refs §§ file-through-raw; mobile contract and
versions § outcome/validation; all platform rows and known blockers/suppliers § matrix/resources;
repeatable source/native probes §§ protocols; per-dependent disposition these own issue numbers above.

A later **passing iOS/Android mobile issue report must hash-bind its evidence to #655/#458**, not
merely cite source from this PR. #459 remains open pending that actual native evidence. The source PR
uses `Link: #459` (not closing) and intentionally includes no product changes beyond this report.
