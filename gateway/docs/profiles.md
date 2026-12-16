# Dialects and vendor profiles

## Dialects

Vendor additions that are a flat record (an addition number, a subtype byte, a level byte) are
described in a JSON file rather than in code:

```bash
FS_DIALECT_FILE=dialects/bsj.json ./fleetsight-gateway
```

The format is in [`dialects/README.md`](../dialects/README.md). A code missing from the file stays
unrecognised and goes to the raw log. The gateway refuses to start with a broken file.

## Vendor profiles

A profile is a reading that cannot apply to every camera: the vendor reuses numbers the standard
already assigns (Streamax), or nests subtypes and scaled values the JSON format cannot describe
(Jimi). The model is not on the wire, so a profile is assigned by device number:

```bash
# one list per profile, separated by ;
FS_PROFILE_IDENTS=jimi=358001,358002;streamax-bus=2080229926
FS_PROFILE_FILE=jimi=/srv/fleetsight/jimi.txt;streamax-bus=/srv/fleetsight/buses.txt
# every camera no list names
FS_PROFILE_DEFAULT=jimi
```

- A camera no list names is read as plain 808, 1078 and T/JSATL12.
- A list beats `FS_PROFILE_DEFAULT`.
- An unknown profile name stops the gateway at startup with the list of known ones.
- A profile with neither numbers nor a file is skipped, since an empty list would match every camera.
- `GET /healthz` and the `profiles` line in the startup log show what is assigned.
- `FS_BUS_IDENTS` and `FS_BUS_FILE` are accepted as aliases for the `streamax-bus` list.

Adding a vendor takes three places: a package in
[`jt808`](https://github.com/assettrackhq/jt808) that reads the bytes, a file next to
`internal/decode/profile.go` that maps them onto the contract, and a row in its `Profiles` table.

### `streamax-bus`

Streamax bus firmware uses additions `0x14`–`0x17`, which JT/T 1078 assigns to video faults:

| Addition | JT/T 1078 | Streamax bus | Distinguishable on the wire |
| --- | --- | --- | --- |
| `0x14` | video fault word, 4 bytes | video alarm word, 4 bytes | no |
| `0x15` | channels without signal, 4 bytes | abnormal behaviour and fatigue, 2 bytes | by length |
| `0x16` | obstructed channels, 4 bytes | route code, 4 bytes | no |
| `0x17` | storage faults, 2 bytes | work type, 1 byte | by length |

For a named camera `0x16` is the route, `0x17` the work type (17 states such as `outbound`,
`parked`, `refuelling`) and `0xE4` the speed limit in force; all three go into the events'
`detail`. `0x15` with fatigue set becomes a `fatigue` event (source `streamax/0x15`); `0x14`, and
`0x15` without fatigue, go to the raw log.

### `jimi`

Jimi IoT (Concox) cameras put everything vendor-specific into addition `0xE8`, whose first two bytes
say what it holds:

| First two bytes | Content | Destination |
| --- | --- | --- |
| `0x2002` | send mode, stored-report flag | not used |
| `0x2003` | battery, signal level, vehicle voltage | parameters: `battery.voltage`, `external.powersource.voltage`, `gsm.signal.level` |
| `0x2005` | optional device status fields | parameters, only the fields present |
| anything else | an alarm code without payload | a product event, or the raw log |

Codes with the same meaning (`0x0401`/`0x0413`, harsh braking) map to one event. Codes the product
has no type for (`0x0C05`, general alarm) go to the raw log.

Jimi cameras send photos and clips as multipart HTTP posts, which a separate listener receives:

```bash
FS_UPLOAD_ADDR=0.0.0.0:8810 FS_UPLOAD_MAX_MB=256 ./fleetsight-gateway
```

It accepts only cameras on the allowlist and answers `404` to any other number. Files are stored
like any other media (`event_clip` for video, `snapshot` for photos), and the same file delivered
twice has the same `key`.
