# #459 — physical-first gap analysis and source inventory

Date: 2026-12-24. Evidence commit: `a6c9809b69c3589125055c25fa2d1bcdb4a7db62`.

**This is not the #459 gate report and proves nothing about a device.** It is what the source, the
installed packages and one Linux host could show, and the list of what only a physical phone can. No
app was built or run, no media was played, no passkey was created and no notification was sent. No
feature that waits for device evidence may cite this file as that evidence. The gate report is a
separate file in this directory; `README.md` says what it holds.

Evidence labels:

- **Measured**: a command was run on this host or against a public endpoint.
- **Source**: read at the evidence commit, or in the installed package whose version is given.
- **Hypothesis**: platform or provider behaviour that no device has shown us. Needs a probe.

All source paths are relative to the repository root at the evidence commit; line numbers are that commit's.

## 1. Baseline

- Measured: remote `main` is `e1834ec98109be1994a3f2add1a47ab0bd12f76f`, three commits past the pin.
  `mobile/` is identical in both. `packages/contract` differs only in settings, letters and event types.
- Measured: the nine direct packages compared in an installed `mobile/node_modules` match the pinned
  lockfile.
- Measured: there is no generated `ios/` or `android/` project and no `dist/` or `build/` in `mobile/`.
  No app binary was found there.
- Source: every CI job at the pin runs on `ubuntu-latest`; mobile gets type generation only.

| Package                                                  | Pinned version           | Native part (source: installed package)                                 |
| -------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------- |
| `expo` / `react-native` / `react`                        | 58.1.1 / 0.88.1 / 19.3.1 |                                                                         |
| `expo-router`                                            | 58.0.34                  |                                                                         |
| `expo-video`                                             | 58.0.14                  | Media3 1.9.1 on Android, HLS module included; podspec minimum iOS 16.4  |
| `@maplibre/maplibre-react-native`                        | 11.5.2                   | MapLibre Native: iOS 6.31.0, Android 13.6.1 (OpenGL), Android minSdk 24 |
| `expo-secure-store`                                      | 58.0.3                   |                                                                         |
| `expo-file-system`                                       | 58.0.16                  | Installed as a dependency of `expo`, not declared or used by the app    |
| Passkey, notification, sharing, document-picker packages | none                     | Not installed                                                           |

## 2. Host

Measured on the Linux x86_64 host the inventory was made on.

| Need                                   | Result                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| iOS build or simulator                 | Impossible here: Linux host; `xcodebuild`, `xcrun`, `pod`, `swift` absent                   |
| Android SDK, emulator, ADB             | `adb`, `emulator`, `sdkmanager`, `avdmanager`, `java`, `gradle` absent                      |
| Hardware acceleration for an emulator  | No `/dev/kvm`                                                                               |
| Physical phone or card reader over USB | No `/dev/bus/usb`; none reachable. The network was not scanned                              |
| Media tools                            | `ffmpeg`, `ffprobe`, `MP4Box` absent. GStreamer can identify files but has no H.264 decoder |
| Available                              | Node, pnpm, Go, Docker, Python 3                                                            |

The gateway and fake-camera images install ffmpeg (`gateway/Dockerfile:16`,
`gateway/Dockerfile.fake-camera:15`), so test streams can be generated later without changing the host.
Neither image is present under a recognisable name, and none was built for this task.

## 3. Fixtures

| Kind       | In the repository                                                                                                             | Gap                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| H.264 MP4  | `apps/server/src/demo/clips/{cabin,road}.mp4` (Constrained Baseline 3.1), `apps/web/src/stories/assets/sample.mp4` (High 3.1) | About 11 KB, 11 KB and 126 KB; all silent, not fragmented, not camera footage |
| Raw H.264  | `gateway/internal/live/testdata/bframes.h264`                                                                                 | A raw stream, not directly a phone playback fixture                           |
| H.265      | None                                                                                                                          | Real camera sample needed                                                     |
| fMP4 / HLS | None stored. The fake camera can generate H.264 only (`gateway/cmd/fake-camera/live.go:64`)                                   | H.265 HLS and a recorded H.265 file                                           |
| MPEG-TS    | None                                                                                                                          | Sample from an SD upload or an older gateway                                  |
| Audio      | None                                                                                                                          | Clip with sound, and an audio-only file                                       |
| DDD        | `apps/server/src/domain/tacho/fixtures/`: `card-gen1`, `card-gen2`, `vu-gen1` (24, 62, 98 KB; MIT)                            | No second-generation vehicle unit file, no file near the 16 MB limit          |
| CSV        | None stored; report export and the media package generate it                                                                  | Capture from a test install                                                   |
| Range      | `apps/server/src/infra/range.test.ts` covers the server parser (not run here)                                                 | No large file for seek, interruption and resume                               |

## 4. Findings by capability

### Maps

- Source: Fleet, track, place and zone maps use MapLibre with clustering, hit testing and camera fit
  (`mobile/src/map/fleet.tsx`, `frame.tsx`). MapLibre is already in the closed list of `mobile/SPEC.md` §3.
- Measured: both CARTO style URLs (`mobile/src/theme/tokens.ts:111`) answered 200 from this host. That
  shows reachability only, not rendering or permitted use.
- Hypothesis: rendering, gestures, memory and theme switching are acceptable on both platforms.
- **Recommendation:** keep MapLibre and add no second map SDK.

### Passkeys

- Source: the server has create, list, remove and sign-in routes (`packages/contract/src/passkeys.ts:94`).
  The app has none of the client side.
- Source: the RP is the host of `FS_CONSOLE_URL`; an IP address or plain HTTP outside localhost gets no
  passkeys (`apps/server/src/access/passkeySite.ts:12`).
- **Source blocker, Android:** the server accepts exactly one origin, the console's web origin
  (`apps/server/src/access/passkeys.ts:90`, `passkeySignIn.ts:68`). Android documents native origins as
  `android:apk-key-hash:<fingerprint>`. If a device confirms that, the server refuses every Android
  native passkey until it accepts an approved list of app origins.
- Source: no `apple-app-site-association` or `assetlinks.json` route exists in the server, and
  `mobile/app.config.ts` declares no associated domains.
- **Hypothesis with product impact:** iOS associated domains are fixed at build time, while this app
  signs in to any self-hosted address. One published build would then cover only the domains compiled
  into it; other installs would need their own build. Android checks a file on the RP host, so it
  should not have the same limit.
- Source: iOS identifiers are `app.routly.mobile` and a default team ID in `mobile/app.config.ts:20-22`.
  Whether that team is provisioned is unverified. The Android signing fingerprint is unknown.
- Source: removing a passkey ends every other session of that person (`passkeys.ts`, `removePasskey`).
- **Candidate:** `react-native-passkeys` 0.4.2, MIT. Measured from npm: peers `expo >=53`,
  `react-native >=0.71`. It is not in Expo 58's bundled version list. Peer ranges do not prove that it
  builds with this stack.
- **Fallback:** password with TOTP remains the default sign-in.

### Native push

- Source: the existing push is browser Web Push: a VAPID key and an endpoint URL, sent without a payload
  (`packages/contract/src/push.ts`, `apps/server/src/infra/push.ts:100`). The host list includes
  `push.apple.com` and `fcm.googleapis.com` for browser endpoints. That is not APNs or FCM app support.
- Source: there is no device-token contract, storage, sender or logout revocation, and no app package.
- Source: the session cookie is stored as `WHEN_UNLOCKED` (`mobile/src/api/session.tsx:212`). A design
  that wakes the app to fetch the alarm therefore cannot count on the cookie while an iPhone is locked.
- **Hypothesis with product impact:** APNs credentials belong to the app's Apple team. A self-hosted
  install cannot send to a shared published app without either holding that credential or using a relay.
- `mobile/SPEC.md` §2 lists push as deliberately absent, so the approved programme needs a spec change.
- **Candidate:** `expo-notifications` `~58.1.11` (Expo 58's bundled range; latest 58.1.12, MIT). It can
  serve direct APNs/FCM or Expo's service, so the package does not settle the provider choice.
- **Fallback:** foreground refresh only; no background alert is promised.

### Live video

- Source: the current gateway writes fMP4 HLS, copies the camera's H.264 or H.265 without transcoding,
  and tags H.265 as `hvc1` (`gateway/internal/live/live.go:425-441`). It does not produce MPEG-TS;
  the server still serves `.ts` for older gateways (`apps/server/src/routes/live.ts:30-36`).
- Source: live audio is dropped (`-an`, `live.go:594`). The app's mute control has nothing to unmute,
  so audio is **not testable on live**.
- Source: B-frames are shown in decode order, a known jerk noted at `live.go:602`.
- Source: the app sends the cookie as an explicit player header (`mobile/src/media/live.tsx:155`).
- Hypothesis: that header reaches the playlist, `init.mp4` and every segment on both platforms.
- Hypothesis: H.265 plays on the chosen iPhones and Android phones; Android support varies by device.
- Source: `Player` does not listen for player errors or stalls. After the stream opens, a playback
  failure or expired cookie in the player has no app-level recovery in this file.
- **Recommendation:** probe `expo-video` first. A second player or a server transcoder is justified only
  by a recorded device failure.

### Recorded video

- **Likely defect, source only:** recording a live H.265 channel does not set the `hvc1` tag
  (`gateway/internal/live/record.go:298-302`), although live HLS sets it because Safari needs it.
  Recordings may therefore fail in AVPlayer. Confirm with a real H.265 recording on an iPhone.
- Source: the server supports single-file Range with 206 and 416 (`apps/server/src/routes/media.ts:113`).
- Source: `video/mp2t` is not in the server's playable list (`media.ts:85`), so a TS file is sent as an
  attachment. Uploads accept `.ts`, `.avi`, `.h264` and `.h265` (`gateway/internal/upload/upload.go:90`).
  How either phone player treats these is unverified.

### Picture in Picture and background

- **Source gap:** the views set `allowsPictureInPicture` (`mobile/src/media/player.tsx:48`,
  `live.tsx:171`), but `mobile/app.config.ts:38` lists `expo-video` without options. In 58.0.14 the
  plugin then adds neither the Android PiP manifest attribute nor the iOS `audio` background mode.
  PiP must be treated as unconfigured.
- **Recommendation:** in the probe build only, set `supportsPictureInPicture: true`. No package needed.
- Hypothesis: live keepalive, session expiry and PiP work together once the app is in the background.

### Files

- Source: the app shares a link through React Native's `Share` (`mobile/src/media/share.ts:40`). It has
  no download, file save or file picker.
- Source: the original DDD is sent as `application/octet-stream` without Range support
  (`apps/server/src/routes/tacho.ts:79-93`). The zip helper sets no Range headers either
  (`apps/server/src/infra/zip.ts:140`). An interrupted DDD or zip must restart; only media files can resume.
- Source: the app's `send` aborts at 20 s including the body (`mobile/src/api/client.ts:73-76`,
  `config/limits.ts:21`), so it is unsuitable for large files.
- **Candidates:** `expo-file-system` `~58.0.16`, already in the native dependency tree; its `DownloadTask`
  declares headers, pause, resume and saved state. `expo-sharing` `~58.0.24` and `expo-document-picker`
  `~58.0.5` only if export and DDD upload need them. All are MIT and in Expo 58's bundled list.
- A saved download state can include request headers. The probe must prove that the cookie is not written
  to unprotected storage or logs.

### Tachograph company card

- Source: `apps/server/src/routes/tachoSync.ts` is a cloud link to Teltonika TachoSync, with an API key
  and a company ID. It is not a card reader. Its client says it was built from the published API
  document and not yet from a live account (`apps/server/src/infra/tachosync.ts:1-2`).
- Source: a search for card-reader, APDU, PC/SC and WebUSB terms found only the company-card number read
  out of DDD files.
- **Outcome:** native company-card parity is refused; there is no implementation to match. TachoSync
  changes stay in the console. DDD files, due dates, upload and export remain separate work.

### Session

- Source: direct `POST /v1/auth/sign-in` with password and TOTP; the cookie is kept in SecureStore, the
  platform cookie jar is not used, and failed sign-outs are retried (`mobile/src/api/session.tsx`).
- `mobile/SPEC.md` §5 still says that React Native's cookie jar carries JSON requests. The code disagrees
  (`credentials: 'omit'`, `client.ts:90`); probes should follow the code.

## 5. Gate by platform

| Capability        | iOS                                       | Android                                                  | Next proof                                          |
| ----------------- | ----------------------------------------- | -------------------------------------------------------- | --------------------------------------------------- |
| Maps              | Implemented, not verified                 | Implemented, not verified                                | Release-like build on a phone                       |
| Passkeys          | Blocked: domain file, entitlement, device | Blocked: server origin, domain file, fingerprint, device | Create, sign in, remove, cancel, wrong RP           |
| Native push       | Blocked: provider, contract, credentials  | Blocked: provider, contract, credentials                 | Cold, background and foreground delivery on a phone |
| Live H.264        | Not verified                              | Not verified                                             | Playback, stall, resume, session expiry             |
| Live H.265        | Not verified; sample missing              | Not verified; sample missing                             | Same, with device model and codec recorded          |
| Live audio        | Unsupported by the gateway                | Unsupported by the gateway                               | None until the gateway sends audio                  |
| H.265 recordings  | Suspected failure                         | Not verified                                             | Real recording, file tag inspected                  |
| MPEG-TS files     | Not verified; sample missing              | Not verified; sample missing                             | Real file through the media route                   |
| PiP               | Not configured                            | Not configured                                           | Probe build with the plugin option                  |
| Downloads and DDD | Not implemented                           | Not implemented                                          | Save, open, interrupt, resume, clean up             |
| Company card      | Refused                                   | Refused                                                  | A source-backed reader integration first            |

## 6. What can be done where

**On this host, after #457 merges:**

- Generate native projects and inspect the manifest, plist and entitlements. This checks configuration only.
- Produce H.264 fMP4 HLS with the gateway and fake camera, and inspect playlists, tags and segments.
- Test server Range, MIME, DDD, CSV and cookie rejection over HTTP.
- Test server passkey rules with its software authenticator. This does not prove native origins.

**Needs a Mac or hosted macOS runner:** iOS compilation and simulator navigation.
**Needs an Android SDK environment:** Android compilation; an emulator also needs virtualization.

**Needs the owner or physical access:**

1. One supported iPhone and at least one Android phone; preferably a second Android phone with a
   different chipset for H.265.
2. Apple signing for the final bundle ID and the Android signing-certificate fingerprint.
3. A stable HTTPS test install whose host can serve both domain-association files.
4. Decisions: APNs/FCM direct, Expo's service or a relay; and whether passkeys must work for every
   self-hosted domain in one published iOS app.
5. Real, shareable camera samples: H.265 live and recorded, MPEG-TS, a clip with audio, and a large file.

## 7. Recommended order

1. After #457, one temporary build with existing packages only: maps, H.264/H.265, PiP option, session expiry.
2. Files with `expo-file-system`; add sharing or the picker only when the probe needs them.
3. Passkeys, after the domain files and the Android origin policy have been reviewed on the server side.
4. Push last, after the provider decision and a reviewed device-token contract.

Every new direct dependency needs approval, because the list in `mobile/SPEC.md` §3 is closed.

## 8. Limits of this report

- No device, simulator, emulator, build, test suite or Docker image was run.
- Platform rules for passkey origins, associated domains and APNs come from general platform knowledge,
  not from documents fetched for this task; they are marked as hypotheses.
- npm metadata was read on 2026-12-24 and proves neither compatibility nor maintenance quality.
- No credentials were accessed. The team ID is not repeated here; it is in the app config.
