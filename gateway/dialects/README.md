# Dialects

Whatever JT/T 808 and 苏标 T/JSATL12 do not describe is manufacturer-specific. A dialect describes
it as data, read from a file, so it can change without a new build:
`FS_DIALECT_FILE=dialects/bsj.json`.

The workflow:

1. The camera is switched on and the gateway logs what it does not understand (`FS_RAW_LOG`; see
   "What the gateway does not understand" in [`../README.md`](../README.md)).
2. `GET /v1/unknown` shows which additions arrive and with which bytes.
3. The bytes are matched against behaviour: what the camera itself showed at that moment, what
   was in the frame.
4. What is confirmed goes into the dialect file. What is not confirmed **stays out**: an event
   guessed from a single coincidence would land in the review queue as a fact.

## Format

```json
{
  "name": "bsj",
  "additions": [
    {
      "id": "0xe5",
      "codeAt": 0,
      "codes": { "0x01": "no_seatbelt", "0x02": "smoking" },
      "levelAt": 1,
      "minLen": 2
    },
    { "id": "0xe6", "type": "sos" }
  ]
}
```

| Field | Purpose |
|---|---|
| `id` | the addition's number in `0x0200`, written as the standard writes it: `"0xe5"` |
| `type` | the contract's event type, when the addition always means one thing |
| `codeAt` + `codes` | the byte holding the subtype and what its values mean; only together |
| `codeWidth` | `1` (default) or `2`: how many bytes the subtype code takes from `codeAt` |
| `levelAt` | the byte with the alarm's level (`0x01` is the standard's "serious" one), sent as `detail.alarmLevel` |
| `minLen` | a body shorter than this is not this addition and goes to the unknown log |

A code missing from `codes` and a body shorter than `minLen` stay unrecognised and go to the
log. That is the point: a dialect answers only for what is written in it.

A file that still sets `severity` loads, and the key is ignored: an alert decides how much an event
matters, not the gateway.

The gateway does not start with a broken file: a gateway quietly running without its dialect
loses events and says nothing about it.

`bsj.example.json` next to this file is a template, not a specification: its numbers are made up
to show the shape. Real ones will come from the log or from the factory's document.
