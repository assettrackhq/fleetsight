# #459 — mobile platform capability feasibility gate

**Gate: open. No physical-device capability is accepted.** Each platform has 18 explicit
`BLOCKED` rows in #459's required order, including two company-card rows.
`blocked` means not tested or not implementable from the current contract, not device failure.

## Evidence contract

- **pass / fail** require a real device, model, OS build, app commit, libraries, sample,
  repeatable steps and redacted native output. No such evidence exists here.
- **blocked** means no physical observation, or no approved build/provider/association.
- This is a feasibility report, not an implementation. No dependency, route, signing or
  provider change is made. Server JSON exists does not mean platform file playback/hand-off
  works. #458/#655 are merged hosted-evidence prerequisites; they are not physical capability evidence.
- Source work may use only the issue-specific fallbacks below; no generic browser exemption.
- Source baseline: `f9f9190b` (current `origin/main`, #663). No mobile source is changed.
- #458 is CLOSED; #655/#663 are MERGED. They establish hosted/navigation evidence lanes, not device capabilities.
  #660 owns the outstanding hosted matrix and its build/device/journal/screenshot artifacts, none supplied here.
  [Evidence rules](README.md) require an artifact for Pass/Fail; none of these physical rows has one.

## Inputs, owners and completion checks

The platform/disposition cell gives each row its required verdict; the next names its resource/sample. For each
platform the physical device model, OS build and app build are **missing and not assigned**. The platform device operator,
with #458 build owners, must supply them, run every row's repeatable step, and retain a
redacted native log/capture naming the sample and libraries. The resource owner named in the
table supplies that row's missing contract, provider, sample or fixture. Nothing is completed.

#458/#655 supply the evidence/documentation route; they cannot supply the missing per-capability device measurements.

| Platform / disposition | Capability and sample                    | Library/current client                                                                           | Supplier and sample                                                                 | Missing input on this platform                                                                                                                    | Completion check                                                                                                          |
| ---------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **iOS — BLOCKED**      | **M** — 3-unit and maximum install fleet | MapLibre 11.5.2; RN 0.88.1; Expo 58.1.1                                                          | Device operator + #463 map owner: offline tiles/RasterReader/license                | iOS model, exact OS build and app build missing; Device, OS; no frame/FPS/memory/large-fleet/attribution/reader measurement                       | Pan/zoom/rotate, cold/warm/offline/background; cluster, hit, list fallback, line and photo credits                        |
| **Android — BLOCKED**  | **M** — 3-unit and maximum install fleet | MapLibre 11.5.2; RN 0.88.1; Expo 58.1.1                                                          | Device operator + #463 map owner: offline tiles/RasterReader/license                | Android model, exact OS build and app build missing; Device, OS; no frame/FPS/memory/large-fleet/attribution/reader measurement                   | Pan/zoom/rotate, cold/warm/offline/background; cluster, hit, list fallback, line and photo credits                        |
| **iOS — BLOCKED**      | **P** — native register/login            | `@simplewebauthn/server`; no native client                                                       | #487 association/native-library reviewer plus each signing owner                    | iOS model, exact OS build and app build missing; Association, native RP derivation, library, OS credential UI; no passing native row              | Options→device credential→server verify; current/private return, relogin/reregister/expired challenge                     |
| **Android — BLOCKED**  | **P** — native register/login            | `@simplewebauthn/server`; no native client                                                       | #487 association/native-library reviewer plus each signing owner                    | Android model, exact OS build and app build missing; Association, native RP derivation, library, OS credential UI; no passing native row          | Options→device credential→server verify; current/private return, relogin/reregister/expired challenge                     |
| **iOS — BLOCKED**      | **U** — allowed/refused push             | No native permission/token/handler library or chosen provider                                    | Equipment board + provider owner; device-token contract and locale cases            | iOS model, exact OS build and app build missing; No approved native contract/provider, APNs/FCM authority, payload/tap/lifecycle proof            | Permission/refusal; foreground/background replaced token; tap and gated topic each open correct target                    |
| **Android — BLOCKED**  | **U** — allowed/refused push             | No native permission/token/handler library or chosen provider                                    | Equipment board + provider owner; device-token contract and locale cases            | Android model, exact OS build and app build missing; No approved native contract/provider, APNs/FCM authority, payload/tap/lifecycle proof        | Permission/refusal; foreground/background replaced token; tap and gated topic each open correct target                    |
| **iOS — BLOCKED**      | **L H264** — live camera                 | Session client and Expo Video; camera owner to provide sample                                    | Device/camera operator's live H264 stream/codec identity and recorded clip          | iOS model, exact OS build and app build missing; Actual encoded stream and phone first-frame/failure evidence absent                              | Open, first frame, channel/quality, loss/resume, stop on leave; continuous red/blue clip distinguishes playing from still |
| **Android — BLOCKED**  | **L H264** — live camera                 | Session client and Expo Video; camera owner to provide sample                                    | Device/camera operator's live H264 stream/codec identity and recorded clip          | Android model, exact OS build and app build missing; Actual encoded stream and phone first-frame/failure evidence absent                          | Open, first frame, channel/quality, loss/resume, stop on leave; continuous red/blue clip distinguishes playing from still |
| **iOS — BLOCKED**      | **L H265** — live camera                 | Expo Video; no native codec test                                                                 | Device/camera operator: **real camera live H265** profile and actual stream         | iOS model, exact OS build and app build missing; Codec OS/device support, failure classification and accurate playback unknown                    | Decode or honest OS refusal; audio/quality/loss/stop; H265 is never inferred from API enum/source passthrough             |
| **Android — BLOCKED**  | **L H265** — live camera                 | Expo Video; no native codec test                                                                 | Device/camera operator: **real camera live H265** profile and actual stream         | Android model, exact OS build and app build missing; Codec OS/device support, failure classification and accurate playback unknown                | Decode or honest OS refusal; audio/quality/loss/stop; H265 is never inferred from API enum/source passthrough             |
| **iOS — BLOCKED**      | **R H265** — recorded camera             | `expo-video@58.0.14`                                                                             | Device/camera operator: **recorded H265** clip bytes, codec, checksum, duration     | iOS model, exact OS build and app build missing; No recorded H265 fixture, physical decoder result, saved-file evidence                           | Play the supplied complete recorded window, channel/audio/quality/refusal; identity matches source                        |
| **Android — BLOCKED**  | **R H265** — recorded camera             | `expo-video@58.0.14`                                                                             | Device/camera operator: **recorded H265** clip bytes, codec, checksum, duration     | Android model, exact OS build and app build missing; No recorded H265 fixture, physical decoder result, saved-file evidence                       | Play the supplied complete recorded window, channel/audio/quality/refusal; identity matches source                        |
| **iOS — BLOCKED**      | **TS** — MPEG-TS segments                | Server `video/mp2t`; gateway HLS may write fMP4 or old TS                                        | Media-route/device owner: .ts playlist/segments and cancel/slow byte sample         | iOS model, exact OS build and app build missing; No measured TS playback, HTTP resume/progress/cancel or retained partial-file test               | Fetch identified segments, verify type/length/range/resume/cancel; play or identify honest decoder refusal                |
| **Android — BLOCKED**  | **TS** — MPEG-TS segments                | Server `video/mp2t`; gateway HLS may write fMP4 or old TS                                        | Media-route/device owner: .ts playlist/segments and cancel/slow byte sample         | Android model, exact OS build and app build missing; No measured TS playback, HTTP resume/progress/cancel or retained partial-file test           | Fetch identified segments, verify type/length/range/resume/cancel; play or identify honest decoder refusal                |
| **iOS — BLOCKED**      | **PIP** — player option                  | Source app `allowsPictureInPicture={controls}`; controls false by default; no generated manifest | #484 build/device owner: build with explicit option and OS trace                    | iOS model, exact OS build and app build missing; No compiled option proof, full-screen-inset values or OS PiP behavior measured                   | On/off, foreground/background/return, orientation/insets, loss/error; record native callback screenshot                   |
| **Android — BLOCKED**  | **PIP** — player option                  | Source app `allowsPictureInPicture={controls}`; controls false by default; no generated manifest | #484 build/device owner: build with explicit option and OS trace                    | Android model, exact OS build and app build missing; No compiled option proof, full-screen-inset values or OS PiP behavior measured               | On/off, foreground/background/return, orientation/insets, loss/error; record native callback screenshot                   |
| **iOS — BLOCKED**      | **FD** — whole/range file                | No native persistent-retrieval adapter                                                           | File-device owner and route owner: known-size/checksum large/slow fixture           | iOS model, exact OS build and app build missing; No download byte/header persistence, retry or verified partial-file cleanup                      | Whole then Range; cancel, failure, cleanup/restart; bytes/checksum match, reject bad code/length/type                     |
| **Android — BLOCKED**  | **FD** — whole/range file                | No native persistent-retrieval adapter                                                           | File-device owner and route owner: known-size/checksum large/slow fixture           | Android model, exact OS build and app build missing; No download byte/header persistence, retry or verified partial-file cleanup                  | Whole then Range; cancel, failure, cleanup/restart; bytes/checksum match, reject bad code/length/type                     |
| **iOS — BLOCKED**      | **FP** — picker                          | No file-picker/provider integration                                                              | Device owner + #486 CSV/DDD sample owner; selected/declined/error provider cases    | iOS model, exact OS build and app build missing; No provider/build or arbitrary-storage boundary; not needed for explicit CSV paste fallback      | Select/cancel/error; valid URI→picker read, import once; no arbitrary filesystem enumeration                              |
| **Android — BLOCKED**  | **FP** — picker                          | No file-picker/provider integration                                                              | Device owner + #486 CSV/DDD sample owner; selected/declined/error provider cases    | Android model, exact OS build and app build missing; No provider/build or arbitrary-storage boundary; not needed for explicit CSV paste fallback  | Select/cancel/error; valid URI→picker read, import once; no arbitrary filesystem enumeration                              |
| **iOS — BLOCKED**      | **SH** — byte-share sheet                | `Share.share` URL title/body only; no persistent file URI                                        | File-device owner + #465/#467/#474/#494/#497/#500 valid/error samples               | iOS model, exact OS build and app build missing; No native system-file hand-off/complete-attachment or privacy cleanup proof                      | Only completed file URI; cancel/drop network no partial; sign-out/next-app access boundary logged                         |
| **Android — BLOCKED**  | **SH** — byte-share sheet                | `Share.share` URL title/body only; no persistent file URI                                        | File-device owner + #465/#467/#474/#494/#497/#500 valid/error samples               | Android model, exact OS build and app build missing; No native system-file hand-off/complete-attachment or privacy cleanup proof                  | Only completed file URI; cancel/drop network no partial; sign-out/next-app access boundary logged                         |
| **iOS — BLOCKED**      | **CC1** — company cloud sync             | Current TachoSync cloud link/read: no card transport                                             | TachoSync/cloud-service owner, **not a phone card-reader hardware owner**           | iOS model, exact OS build and app build missing; **App native card reader is refused: no implementation to match**                                | No future reader test admitted; no phone APDU/card equivalence exists                                                     |
| **Android — BLOCKED**  | **CC1** — company cloud sync             | Current TachoSync cloud link/read: no card transport                                             | TachoSync/cloud-service owner, **not a phone card-reader hardware owner**           | Android model, exact OS build and app build missing; **App native card reader is refused: no implementation to match**                            | No future reader test admitted; no phone APDU/card equivalence exists                                                     |
| **iOS — BLOCKED**      | **CC2** — read-only cloud status         | TachoSync cloud status: no card transport; no app link/unlink/run                                | #488/status fixture owner + operator; #562 keeps admin console-only                 | iOS model, exact OS build and app build missing; No #488 read-only `GET /v1/tacho/sync` observation; no native administration path is granted     | Only read-only status if separately requested; no link/unlink/import and no physical-card equivalence                     |
| **Android — BLOCKED**  | **CC2** — read-only cloud status         | TachoSync cloud status: no card transport; no app link/unlink/run                                | #488/status fixture owner + operator; #562 keeps admin console-only                 | Android model, exact OS build and app build missing; No #488 read-only `GET /v1/tacho/sync` observation; no native administration path is granted | Only read-only status if separately requested; no link/unlink/import and no physical-card equivalence                     |
| **iOS — BLOCKED**      | **DDD** — file identity                  | No native picker/saver                                                                           | #494 sample owner: duplicate/damaged/one/many-unit DDD, explicit personal-data case | iOS model, exact OS build and app build missing; No binary-file picker/upload/settle/duplicate/match cleanup identity receipt                     | Pick; on-device hash; confirm upload/match; import log retained/no sensitive file contents                                |
| **Android — BLOCKED**  | **DDD** — file identity                  | No native picker/saver                                                                           | #494 sample owner: duplicate/damaged/one/many-unit DDD, explicit personal-data case | Android model, exact OS build and app build missing; No binary-file picker/upload/settle/duplicate/match cleanup identity receipt                 | Pick; on-device hash; confirm upload/match; import log retained/no sensitive file contents                                |
| **iOS — BLOCKED**      | **XP** — period tacho ZIP                | No native persistence/saver                                                                      | #497 sample owner: vehicle/driver period, missing-original ZIP, roles/cancel        | iOS model, exact OS build and app build missing; No complete archive/file-retention verification                                                  | Exact filter and filename; response code; completed bytes/manifests; no partial; tracking separately                      |
| **Android — BLOCKED**  | **XP** — period tacho ZIP                | No native persistence/saver                                                                      | #497 sample owner: vehicle/driver period, missing-original ZIP, roles/cancel        | Android model, exact OS build and app build missing; No complete archive/file-retention verification                                              | Exact filter and filename; response code; completed bytes/manifests; no partial; tracking separately                      |
| **iOS — BLOCKED**      | **RE** — existing report export          | CSV/MD server formats exist; no native file hand-off                                             | #467 sample owner: saved report, result, CSV/MD bytes                               | iOS model, exact OS build and app build missing; No saved-result binary hand-off, filename or completed-after-save proof                          | Run/open saved result; compare format/params; persisted complete bytes; all errors no partial                             |
| **Android — BLOCKED**  | **RE** — existing report export          | CSV/MD server formats exist; no native file hand-off                                             | #467 sample owner: saved report, result, CSV/MD bytes                               | Android model, exact OS build and app build missing; No saved-result binary hand-off, filename or completed-after-save proof                      | Run/open saved result; compare format/params; persisted complete bytes; all errors no partial                             |
| **iOS — BLOCKED**      | **SE** — series/messages                 | No client CSV/JSON convert/save/share layer                                                      | #500 sample owner: full, `more`, `truncated` response and expected rows             | iOS model, exact OS build and app build missing; No generated completed files, truncation provenance or native hand-off                           | `more` narrows messages; `truncated` warns and labels the file incomplete while export stays available                    |
| **Android — BLOCKED**  | **SE** — series/messages                 | No client CSV/JSON convert/save/share layer                                                      | #500 sample owner: full, `more`, `truncated` response and expected rows             | Android model, exact OS build and app build missing; No generated completed files, truncation provenance or native hand-off                       | `more` narrows messages; `truncated` warns and labels the file incomplete while export stays available                    |
| **iOS — BLOCKED**      | **AG** — source/list aggregation         | Library/API contract; no native file claim                                                       | #463/#467/#474/#475/#483/#486 respective UI/issues owners                           | iOS model, exact OS build and app build missing; This row only bounds dependent work, not any of their missing device probes                      | Each permitted list/table/paste/queue fallback separately; no claim of device/video/native picker success                 |
| **Android — BLOCKED**  | **AG** — source/list aggregation         | Library/API contract; no native file claim                                                       | #463/#467/#474/#475/#483/#486 respective UI/issues owners                           | Android model, exact OS build and app build missing; This row only bounds dependent work, not any of their missing device probes                  | Each permitted list/table/paste/queue fallback separately; no claim of device/video/native picker success                 |

## Directly checked source facts

### Current inventory

- [mobile manifest](../../../../mobile/package.json): Expo **58.1.1**, RN **0.88.1**, React **19.3.1**, Expo Router **58.0.34**, SecureStore **58.0.3**, Linking **58.0.17**, expo-video **58.0.14**, MapLibre **11.5.2** (all MIT). SDK 58 includes no WebView and no automatic platform service.
- Locked dependencies include `expo-file-system@58.0.16` (MIT), but no mobile file/picker/sharing/passkey/push adapter imports it. Bare `node_modules` resolves bare imports, not registered capability/enabling config.
- [Base app configuration](../../../../mobile/app.config.ts), [session](../../../../mobile/src/api/session.tsx),
  [typed API](../../../../mobile/src/api/client.ts): only app identity/scheme/plugins in checked-in config;
  generated `ios/`, `android/` are ignored. No signing entitlement, native APNs token, app/site
  association artifact or system file picker exporter is provided. No configured map key.
- Current imports of native push/pickers/passkey adapters are absent from tracked mobile source.
  No credentials were read or providers logged into. Node_modules was used only to check locked metadata;
  external npm metadata is never a device probe.

### Maps #463

- [Fleet map](../../../../mobile/src/map/fleet.tsx) uses MapLibre sources/layers, clustered hit areas
  and visual colour thresholds, individual/cluster `onPress`. Hit boxes are plain-JS assumptions; camera viewport
  equality is declared, not a density/frame result. MapLibre does not promise offline access or VoiceOver.
- [Track map](../../../../mobile/src/map/track.tsx) pins start/end/cursor/P0 and four-degree colour semantics.
  - [Map style](../../../../mobile/src/map/style.ts) supports a local no-network fixture mode; it is not an offline-map guarantee.
    Those are source facts—not visible brightness/contrast, hit-target or VoiceOver evidence.
- App pin rendering and selection are distinct; camera-fit refresh and redraw races weren't device-measured.
- **may proceed with fallback: #463**, bounded to the existing map port and parity with web:
  map-adapter/source-style tests, markers/track/history/places, camera/stable IDs, list equivalents and
  before-device-snapshot evidence. It must record these samples as source-only/unmeasured. No map replacement
  or offscreen renderer/cache/download claim; real MapLibre density/hit/offline/reader devices remain blocked.

### H264/H265/TS, lifecycle, PiP #465, #475, #483, #484

- [live client](../../../../mobile/src/media/live.tsx) requests `start`/`stop`; its `playing` flag follows waiting/source
  load plus an error branch, but it has no first-frame callback evidence. Failure states are not fully distinguished;
  this is a source gap, not a statement about how built native controls behave.
- [player](../../../../mobile/src/media/player.tsx) sets `allowsPictureInPicture={kind !== 'audio'}`;
  [live](../../../../mobile/src/media/live.tsx) sets `allowsPictureInPicture={controls}` with controls false by
  default. These are source options, not automatic-PiP or physical behavior; no native build config is supplied.
- [gateway](../../../../gateway/internal/live/live.go) emits copy-codec HLS fMP4 and retains H265 source
  identity; B-frame continuation checks are not playback. [live route](../../../../apps/server/src/routes/live.ts)
  serves `.ts` as `video/mp2t`; no native codec or persistence support follows from those bytes.
- Existing code can request/play an HLS address and server file bytes, but cannot decide device decoding.
  Real camera sample/profile, duration/codec identity, refusal and saved bytes must be supplied separately.
- **may proceed with fallback: #465** authored media-story/file metadata, pending/refusal evidence,
  media download/share preparation and recorded-H265 supplied fixtures. #475 exclusively owns SD inventory/stills.
- **may proceed with fallback: #475** SD inventory/still/paged pulls through `media/card` and supplied
  JSON/photo fixtures; wait/retry/error/clock handling may be source-tested without a physical card.
- **may proceed with fallback: #483** form/queue ID/progress/retry/cancel/order/reload and an explicit
  foreground-only/no-background treatment. Device camera-offline/sleep behavior remains the physical probe.
- **may proceed with fallback: #484** state/retry/recording/idle/stop code and fixture stream only, while
  live H264/H265/TS and PiP stay blocked/unverified. Not an automatic-pip or H265 claim.

### Reports, dashboards, groups, raw data #467, #476, #486, #500

- [reports route](../../../../packages/contract/src/reports.ts) `POST /v1/reports/run` supports formats
  json/csv/md (`report_format`). The existing server forms may be requested; no mobile-native file hand-off exists.
- [messages](../../../../packages/contract/src/telemetry.ts) has **`more`** and newest-first views.
  [sensors/series](../../../../packages/contract/src/telemetry.ts) is `every=1` with
  **optional `truncated`**, evaluated points `at,position,values,params`; domain cap is 100,000 and messages
  cap is 5,000 (more means narrower). `more` **never** belongs on the series export.
- **may proceed with fallback: #467** catalogue/recent/filters/source detail/saved results/chart-to-table.
  CSV/MD generation uses the existing route; local file save/share is the named FD/SH blocker, not a fake server dependency.
  Issue body is `#467` saved reports/results/export, not a passkey lane.
- **may proceed: #476** board/parameters/comparison/widgets/read-only layout with fixture summaries and
  a table fallback; no whole-board export exists or is invented. Device keyboard/readability/density is measured
  when physical-device evidence exists; a fake-map/table screenshot does not substitute for mapped/photo evidence.
- #474 is **not a dashboard row**: hold status/cancel outstanding share-links may use a source screen and API,
  but whole-original-package download/save/share and example ZIP retention require FD/SH; no request authorization.
- **may proceed with fallback: #486** typed group form/tree/reorder/permission/dry-run/one-batch commit,
  with **CSV paste-text as its explicit source fallback**. It is unit-group CSV import, not trip/timestamp import.
  Native FP, a real file error/status receipt, duplicate cases and no log of sensitive contents remain blocked.
- **may proceed with fallback: #500** day-window selection, newest messages, pagination, `GET /v1/vehicles/{id}/sensors/series?every=1`,
  client CSV/JSON conversion with explicit incomplete warnings and filenames; a share is allowed with the warning;
  `messages.more` and `series.truncated` are distinct. No **new server export endpoint** is admitted or provided here.

### Passkeys #487

- [accepted RP](../../../../apps/server/src/access/passkeySite.ts) RP is hostname and HTTPS origin exactly
  (`localhost:5181`). [contract](../../../../packages/contract/src/passkeys.ts) has discoverable/registered
  options/verify/delete plus password reauthentication. [marker session](../../../../apps/server/src/routes/auth.ts)
  returns one signed session after user verification. No native ASAuthorization/PN with RP conversion.

| Required association assertion                                                                                                | Owner                                                                  | Current disposition                                                           |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `/.well-known/apple-app-site-association`: appIDs = TeamID.bundle, `webcredentials`                                           | Public server/site owner + Apple developer; no credentials needed here | Real domain association, signing material and entitlement are absent          |
| `/.well-known/assetlinks.json`: Android package+SHA256 certificate fingerprints, `delegate_permission/common.get_login_creds` | Android signing owner + site operator; real app not debug signature    | Domain `<raw public site host>` has no fixed app association here             |
| RP ID accepted currently hostname/browser not iOS bundle nor Android `android:apk-key-hash:<base64url(SHA256(signing-cert))>` | Server #487 domain owner + native adapter reviewer                     | Contract predesign required; only proposed input—not an accepted native route |
| Native RP mapping + challenge JSON/UTF8 bytes and preserve UV/session                                                         | Native bridge/library engineer + mobile/device operator                | No native handler, association capture, signing identity or adjacent `pass`   |

- **waits: #487** — both passkey rows are BLOCKED. Its body explicitly says work starts only with a passing
  platform passkey row and no control before it. A browser/Chrome flow does not satisfy that condition.
- A future probe must feed the exact server challenge into the OS native request, retain server-issuing
  credentials, submit the matching signed response, verify and preserve the returned session, then log out/relogin.

### Push #498

- [API](../../../../packages/contract/src/push.ts) `PushEndpoint` contains only an `endpoint` URL;
  [server service](../../../../apps/server/src/infra/push.ts) sends payload-less Web Push with a per-organisation
  VAPID key pair, then the browser reads `/v1/push/latest`. Mobile imports no endpoint, permission request,
  APNs/FCM token, rerun, role-change unregister nor notification tap deep link.
- [alarm contract](../../../../packages/contract/src/stream.ts) defines alarm `groups`, `type`, `severity`
  and optional `to`. Browser preferences/channels affect a person's registered browser. Actual provider title, body/locale/filter,
  tap intent or delivery are not established. **No native provider is chosen**. Provider locale/lifecycle
  inputs are its owner's contract gap; no en/ru payload or internal-message fallback is claimed.
- **waits: #498**: equipment-board choice of provider/service owner; separately authorized native contract
  in generated OpenAPI; native token/provider/signing authority. Thereafter
  permission/refusal, foreground/background/replaced-token/tap/locale/filter/literal-message cases each need
  their row. Browser Web Push subscriptions are not a substitute. No provider login or credential is attempted.

### DDD and audit export #494, #497

- [DDD routes](../../../../packages/contract/src/tacho.ts) already exists for multipart upload, file list
  confrontations, media original, unit track operations; [ZIP](../../../../apps/server/src/routes/tacho.ts) supports vehicle/driver,
  from/to, `MISSING.txt`. Server bytes do not supply OS picker/share.
- **may proceed with fallback: #494** explicit fixture selection, hash/duplicate/error handling, unit
  confirmation, import-log and pending/redacted-display source work. That does not emulate a provider hash.
  A real system picker blocks FP; original-file saving blocks FD/SH; unchanged bytes still go to the server.
- **may proceed with fallback: #497** read/update/delete unit tracking with confirmation/current known unit
  can use typed unit API and source fixtures; the audit-ZIP/save/share half waits FD/SH. There is no card reader.
  Personal information/file audit expectations apply to uploaded filenames, not logging credentials/contents.
- Fixtures: [card-gen1.ddd](../../../../apps/server/src/domain/tacho/fixtures/card-gen1.ddd)
  SHA256 `f3130e19930c9ca151509b1ce13d7282fb7cf492a527502cf9b280c95e55f5c1`;
  [card-gen2.ddd](../../../../apps/server/src/domain/tacho/fixtures/card-gen2.ddd)
  `e804d3d9abfd20f6f69fe72cfe3d3efce6b9479c587fba668f145d9c6a7255e3`;
  [vu-gen1.ddd](../../../../apps/server/src/domain/tacho/fixtures/vu-gen1.ddd)
  `62b0969083acc32e3a5ea01b3b442f9350d88ad864c15c481b4cc1b12e64d8d2`.
  These are measured fixture receipts, not a hardware claim.

### Company card — answer from the issue's named source

- [`tachoSync.ts`](../../../../apps/server/src/routes/tachoSync.ts) is only cloud-account link/run/unlink etc.
  [cloud domain](../../../../apps/server/src/domain/tacho/sync.ts) lists company/vehicles/drivers and remote
  card archives for the linked service. Its identity/role checks are no physical-card capability.
- **No PC/SC, USB, APDU or phone card I/O** is in mobile or the server route. Cloud company/vehicle slip/upload/read
  must not be offered as a physical-card equivalent.
- Therefore **an app company-card reader is REFUSED: there is no implementation to match**. Not “waiting for
  future reader hardware”; no native reader/cloud equivalence is admitted. An app reader requires a new specified,
  approved request—not presumed availability from TachoSync. #497's tracking/export behavior stays separate.

## Exact issue dispositions — one disposition per issue

### #463 — maps, photos and history over the existing port

**may proceed with a named fallback**: list-first/source-only map-adapter tests and snapshots,
markers/track/history/places over the current MapLibre port, no second map implementation.
Current `MapView`, camera, styles and line/photo layers are the source baseline.
**Provider/sample owner**: #463 device operator supplies small/max-fleet/offline/accessibility samples.
**Blocked**: physical MapLibre rendering, frame/network/camera tests and reader hit access; M remains BLOCKED.

### #465 — media story/files, playback, save/share

**may proceed with a named fallback**: media-story/file metadata, download/share preparation, pending/refusal
screens and evidence-link creation from existing media-library responses. #475 alone owns SD inventory/stills.
**Provider/sample owner**: #465 operator supplies original media/story/download fixtures including recorded H265.
**Blocked**: FD, SH and native codecs/PiP. A local file exists only after on-device persistence evidence.

### #467 — reports, saved results and export

**may proceed with a named fallback**: typed runs/recent results/parameters/chart-to-table source handling,
CSV/MD conversion and share preparation. These are report results, not a passkey screen.
**Provider/sample owner**: #467 fixture owner compares run/saved-result/source CSV/MD bytes.
**Blocked**: actual persistence/completed file/system sheet, RE/FD/SH. Existing `reports/run` is sufficient;
there is no requirement for a parallel report-download API, but completion remains a native-file gate.

### #474 — holds, evidence packages and share links

**may proceed with a named fallback**: holds/share-link status/cancel/event-screens and offline/list handling,
against typed fixtures and current APIs, with completion labeled "prepared", not "saved" until file probes.
**Provider/sample owner**: #474 fixture owner supplies event, package role, expiry/cancellation cases.
**Blocked**: complete ZIP/file/system hand-off through FD/SH and link metadata adherence on a real device.
No dashboard/design-parity scope is admitted here.

### #475 — SD inventory, stills and pull-file reads

**may proceed with a named fallback**: API typed card tree/segments/file identity,
at/pull HTTP request/wait/retry/source-time and supplied still-image fixtures via the shared client.
**Provider/sample owner**: #475 HTTP fixture/device owner supplies actual card layout, frame, byte/paged pulls.
**Blocked**: real camera's byte/time availability, identity, checking originating-camera source, FD/SH.
It is not a protocol decoder. A remote server-mediated card does not imply memory-card phone access.

### #476 — read-only dashboards

**may proceed**: typed board/current/compare widget/parameter/source-detail/table fallback
and tabs/density/layout source tests. Fixture results are view data, not a device-met probe pass.
**Provider/sample owner**: #476 fixture/device owner supplies all statistics variants and large text/keyboard cases.
**Blocked**: physical map/photo or unknown-symbol fallback until its own device evidence. No whole-dashboard export
or parametric score calculation is invented. Dashboard device acceptance is separate from report-file evidence.

### #483 — SD pull request and foreground queue

**may proceed with a named fallback**: server-started node-edged request/form, persisted IDs,
source queue progress/order/retry/cancel/reload and offline/no-background explanation.
**Provider/sample owner**: #483 request/lifecycle fixture owner and #562 device operator supply cancelled states.
**Blocked**: phone background, camera offline/sleep and any live-playback verification. This is not #484's live queue.

### #484 — live state, recording, codecs, MPEG-TS and PiP

**may proceed with a named fallback**: screen state/lifecycle/recording/stop/error handling,
fixture stream tests and external links; current H264 source can be exercised without asserting the real stream.
**Provider/sample owner**: labelled web H264 followed by actual camera H264, live/recorded H265,
TS segments/protocol trace, lawful OS PiP and real screen-inset build from #484/camera operators.
**Blocked**: any live-H264/H265, recorded-H265, TS or PiP pass. Codec names/part IDs are not playback proof.
PiP remains manual/app-flag-gated only, not automatic simulated background behavior.

### #486 — groups and bulk CSV import

**may proceed with a named fallback**: typed immutable groups/tree/role denied/batch auth,
preview rejects/per-unit validation and a single batched transaction can use pasted CSV text.
**Provider/sample owner**: #486 supplies zero/many-unit mapping, role and invalid/duplicate sample records.
**Blocked**: system file picker, actual group memberships/reload/one-file error log through a real provider.
Pasting text is explicitly permitted; inventing a provider/libre fallback or doing per-unit session edits is not.

### #487 — native passkeys

**waits unconditionally** while both device rows are BLOCKED. It expressly starts only when a platform
passkey row passes; native controls must not be rendered without one. No Chrome/browser waiver applies.
**Provider/sample owner**: signing/site association and approved native-origin contract owners, then a native-device operator.
It does not inherit a Halo/arin-web fixture pass or credentials. RP/origin/library/version/association identity
must agree with the actual OS artifact before claiming a verified sign-in/registration/session.

### #494 — DDD import

**may proceed with a named fallback**: selected source fixture, hash/duplicate/damage/role/unit matching,
server-upload/log/pending identities and error cases chosen through a fixture/test source—not a fake provider.
**Provider/sample owner**: #494 role/log fixture owner supplies original DDD path and personal-data handling.
**Blocked**: actual FP provider, local file hash provenance and OS save of complete originals through FD/SH.
The phone never interprets the DDD; the server hash/packed result decides matching and replaces no evidence.

### #497 — audit ZIP and unit tracking

**may proceed with a named fallback**: typed vehicle/unit-status tracking/create/update/delete
and role/clear-confirmation known responses; test periods and missing-original ZIP metadata can be fixture-driven.
**Provider/sample owner**: #497 supplies audit original byte/replacement/status cases plus file owner for ZIP.
**Blocked**: full ZIP/period FD/SH and operating-device persistence. App **phone reads no card**;
card hardware must not become a prerequisite or substitute for unrelated unit tracking.

### #498 — native alerts

**waits**: first choose APNs/Android/provider/service owner, then approve and generate a server device-token contract,
provide native library/permission/deep-link adapter and known push signing authority.
**Provider/sample owner**: #498 provider/site owner and human equipment board; no provider sign-in in this report.
Browser subscription fields are not a native provider. Notification copy/localization, tap/filter/lifecycle/version
must be validated on both devices before the U row changes. No background or silent-background exemption is invented.

### #500 — raw messages, sensor series and export conversion

**may proceed with a named fallback**: list/newest/day-window/narrow `messages.more`, typed `every=1`
series request with selected sensors and client CSV/JSON conversion, source fixture row/direction comparisons.
**Provider/sample owner**: #500 supplies full, narrowed and truncated server contract answers, per-sensor missing values.
`series.truncated` requires an incomplete warning and an incomplete-labelled filename; CSV/JSON export
remains available; truncation never removes export availability. `messages.more` remains distinct from `series.truncated`.
**Blocked**: actual native saving/share-hand-off FD/SH, including correct persisted warning/filename.
The original data endpoint and client conversion are sufficient; no new server route or backend ZIP is added.

## Candidate registry, no install/change

| Library candidate       | Exact pinned/current metadata, license            | Existing counterpart or source gap                                   | Approval gate                                                |
| ----------------------- | ------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------ |
| MapLibre React Native   | 11.5.2, MIT, current lock                         | Existing map view/camera/hit selection                               | #463; before after snapshots/no second map                   |
| `expo-video`            | 58.0.14, MIT, current lock                        | Current clip/live playback, not files/range/codec prover             | #484/#465 actual profile+device build                        |
| `expo-file-system`      | current SDK58 bundled candidate 58.0.16, MIT      | Missing local full-download byte lifecycle, not typed client request | feasibility+closed list only; checksum/share integration TBD |
| `expo-sharing`          | 58.0.24, MIT, from Expo bundled modules installed | Existing `Share.share url`, cannot save raw bytes                    | #465/#467/#474/#497/#500 provider cases                      |
| `expo-document-picker`  | 58.0.5, MIT, SDK bundled module                   | Missing platform provider picker, not paste CSV fallback             | #486/#494 rejection+cancel/no log tests first                |
| `expo-notifications`    | 58.1.11, MIT, bundled modules                     | Missing native token/permissions, no server device contract          | blocked #498 architecture; not provider approval             |
| `react-native-passkeys` | 0.4.2, MIT, public npm peers Expo>=53/RN>=0.71    | Empty native WebAuthn bridge; stores no code to replace              | #487 waits native association/base origin decision           |

## Validation and residue

- Reviewed base: `f9f9190b` after rebase; #458/#655 are CLOSED/MERGED; #660 still owns missing hosted evidence.
  This PR changes only the report.
- Standard mobile workspace checks passed on this report: `npm run contract:types`, `contract:check`,
  `type-check`, `lint`; `npm test -- --maxWorkers=2` ⇒ **6 files/36 tests**. The ignored existing Vite 8.4.2
  link resolves the locked Vitest peer; no dependency version was added or changed.
- Root `pnpm check` and `pnpm test:ci` preceded the commit after report formatting. Test counts are tooling
  evidence, not platform acceptance.
- **Executed: static source/metadata analysis and JS unit tests only. Not executed: iOS/Android build,
  signing, physical device, camera H264/H265, saved-file system sheet, PCSC reader, APNs/FCM contact.**
- Current provider sample availability and dates are unknown; no time guarantee and no false pass/fail.
  Full capture protocol must include identifiers above and call exact API paths; blocked cells must be
  cleared individually by supplied evidence on later owned screens (#562) with no trace black-box reuse.
