# Gate evidence

The reports that #459, #463 and #503–#506 deliver. A gate report is a Markdown file named
`<issue>-<subject>.md`, committed by the pull request that closes the gate.

`459-source-inventory.md` is not one: it is the desk study #459 starts from, made without a device.

## What a report holds

- The commit tested, the build identifier and the server version it spoke to.
- For each device: model, OS version and build. For a simulator: the runtime, and the word simulator.
- The versions of the native packages and providers involved.
- One row per capability and platform, with the outcome, what was observed and a link to the artifact:
  a log, a screenshot, a recording, or the checksum of a sample.
- Who ran it and when, and what was redacted.

## Outcomes

| Outcome        | Meaning                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------- |
| Pass           | Observed on the named device, with an artifact                                              |
| Fail           | Observed not to work, with the log and the issue that owns the repair                       |
| Blocked        | Could not be tried. Names what is missing: device, asset, provider, contract or entitlement |
| Deferred       | Not tried by decision. Names the decision                                                   |
| Not applicable | Excluded by `../decisions.md`                                                               |

A row without an artifact is never Pass or Fail. A result on one platform says nothing about the
other, and a simulator says nothing about hardware.

## When a gate closes

#459 and #463 close when the report is merged and every row has one of these outcomes, including when
some are Fail, Blocked or Deferred. Blocked is an answer: the platform is not supported for that
capability until a later report says otherwise. It is not an unchecked box, and it waives nothing: the
features that need the capability keep their fallback or wait.

#503–#506 accept the epic, so an unfavourable row there stays visible in #562 and is not called parity.
