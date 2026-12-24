# Decisions behind the mobile parity plan

The identifiers below name decisions of the principal, the person who owns the product scope. They
are not Git commits and resolve to nothing in this repository; the text here is the record.

| Decision                               | What it settles                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| `a7e322ba-e63d-44dc-9744-afb2eca84191` | Which operational editing the app gets                                                |
| `fefc7151`                             | Confirms it, and leaves out all command execution                                     |
| `3aa609d2`, 15:55Z                     | Standard reports and dashboards: view and run only                                    |
| `9f26bc1a-1909-4fd7-8dd5-0fcc8518ccd0` | Earlier answer with full authoring; superseded by `3aa609d2`                          |
| `8fa9c3d5`                             | Approves the plan, its issues and the build, once the plan had passed its last review |

`plan.sha256` identifies the plan as approved on 24 December 2026. It is not a hash of any file here;
`plan.md` explains the difference.

## In the app

- **Units** (`a7e322ba`, `fefc7151`): onboarding, CSV import, deletion and restore from the trash.
- **Editing** (`a7e322ba`, `fefc7151`): units, unit groups, drivers, zones and zone groups.
- **Calibration** (`a7e322ba`, `fefc7151`): the calibration points of one unit's sensor and no other
  field of it.
- **Reports and dashboards** (`3aa609d2`): list and run what is already saved, with the date, unit,
  group and comparison parameters the contract supports; charts and tables; a report's result as
  JSON, CSV or Markdown.
- **Personal account:** profile, password, email, two-factor, passkeys, recovery, preferences and
  deletion of one's own account. Accepting an invitation is here too: it is not administration.
- **Command history:** read only. A queued command is a fact on the screen, not an offer to cancel it.

## Console only

- **Custom authoring** (`3aa609d2`): the report builder and saved reports; creating, editing, sharing
  and copying dashboards; writing unit views.
- **Commands** (`fefc7151`): sending, cancelling and retrying. Cancelling is not an exception made for
  safety.
- **Rules and templates** (`a7e322ba`, `fefc7151`): alert rules, sensor templates, command templates
  and formulas.
- **TachoSync administration:** API keys, linking companies, remote import. The app reads the status.
- **Administration:** the organisation, its settings, retention, mail and branding, people, roles,
  invitations, API keys, MCP, device authorisation, audit, API request logs, billing.
- **Permanent deletion from the trash.**

Epic #562 holds these exclusions. They have no implementation issue, and nothing waits for one.

## Conditional or deferred

- **Native push (#498)** needs an approved provider, a server contract for device tokens and an owner
  for the credentials. The existing `/v1/push/*` routes serve browsers and are not reused.
- **Native passkeys (#487)** need the #459 result on associated domains and accepted origins. Password
  with TOTP stays the default sign-in.
- **Reading a company card** is deferred: no reader integration exists to match. TachoSync is a cloud
  link, not a reader.

## Changes to the issue structure

- **#501 is folded into #496 and #502.** It repeated their criteria: calibration writes only
  `calibration`, and command history sends nothing. #496 and #502 carry them as tests, #501 has no
  work of its own, and #503 depends on those two instead.
- **#459 and #463 stay issues**, because each delivers something a pull request commits: the
  feasibility report, and the map port with its decision record. `evidence/README.md` defines the
  report and when it closes the gate.
- **#503–#506 are acceptance checks of epic #562, not standalone features.** They run on what the
  features have merged, fix nothing themselves and are closed by their own report. A failure opens or
  reopens the issue that owns the behaviour.
- **#459 now follows #458.** The historical plan let it start after #457 alone. The order CI, hosted
  navigation, feasibility report gives the probe a build whose navigation is already proven.
- **References use issue numbers.** The labels of the historical plan collided and are kept only in
  `issue-map.json`.

## Required checks

No required mobile check was opted into. As read on 24 December 2026, the ruleset of `main` requires
`check`, `web`, `server (1)` to `server (4)`, `commits`, `gateway` and `e2e`, and no mobile or
screenshot check. Adding one is an action of the repository owner in the repository settings, after
the check has run on real pull requests and merge groups. No pull request of this plan can do it or
claim it.
