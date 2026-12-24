# Mobile end-user parity plan

A person who uses the console day to day can do the same work in the native app: fleet, events,
video, find, trips, sensors, drivers, tachograph, standard reports and dashboards, and their own
account. Administration, authoring of reports, dashboards, rules and templates, and sending device
commands stay in the console. The tracker is epic #562; this directory holds what its issues rest on.

| File                                   | What it holds                                                        |
| -------------------------------------- | -------------------------------------------------------------------- |
| [shared-rules.md](shared-rules.md)     | The rules every pull request of the plan follows                     |
| [decisions.md](decisions.md)           | The product decisions, and what they include and exclude             |
| [matrix.md](matrix.md)                 | Capability by capability: the audited baseline, the owner, the proof |
| [coverage.json](coverage.json)         | Every audited contract operation with its owner or its exclusion     |
| [dependencies.json](dependencies.json) | Which issue waits for which, and what each one owns                  |
| [issue-map.json](issue-map.json)       | The labels of the historical plan and the issue behind each          |
| [evidence/](evidence/README.md)        | The gate reports, and the form they take                             |
| [plan.sha256](plan.sha256)             | The hash of the historical plan approved on 24 December 2026         |

## What the audit commit means

The plan was cut from an audit of the source at `a6c9809b69c3589125055c25fa2d1bcdb4a7db62`. That
commit is used for the audit only.

- **Existing behaviour is judged at the base of each pull request**, the `origin/main` it is rebased
  on, never at the audit commit. "Preserve" means what the app does at that base.
- **The contract is read at that base too.** An author and a reviewer check the routes, fields,
  enums and actions an issue names against `packages/contract` there. Where the plan and the
  contract disagree, the contract is right, and the pull request corrects the plan.
- **The counts are historical.** The OpenAPI file at the audit commit held 167 paths, 217 operations
  and 346 schemas. They size the snapshot in `coverage.json` and claim nothing about current `main`.
- **The hash authenticates the historical plan only.** `plan.sha256` is the SHA-256 of the document
  approved on 24 December 2026, which is not in this repository. The files here are rewritten from
  it: they carry issue numbers, corrections and rules it did not have, and do not hash to that value.

## Navigation

The audited app has four tabs: **Fleet, Events, Find, Videos**. Unit screens, Drivers, Tachograph and
Account are pushed destinations, not tabs. The plan adds one fifth tab, **More**, and moves nothing
else out of its place.

- **Fleet** keeps units, drivers and tachograph, and gains groups and zones.
- **Events** keeps the review queue and gains the full filters and trip chronology.
- **Find** stays the passage search it is.
- **Videos** keeps Saved, Pulled and Shared, and gives access to SD files and live walls.
- **More** holds reports, dashboards, unit views, account, security, notifications, entity search,
  Help and About.

#460 publishes the route registry before any destination is added. Public pages opened by a token stay
in the system browser.

## Order of work

`dependencies.json` is the order; the list below only explains it. An issue is ready when everything
it depends on is settled: closed as completed with its work on `main`, or closed as not planned with
the reason written on it. An open prerequisite makes an issue wait; it does not make it unfinished
as a description. A branch, a plan or an open pull request settles nothing.

1. **CI.** #457 installs the mobile tests and the scoped Linux job. #458 then proves hosted iOS
   navigation and screenshots. That hosted job is still a prerequisite of the feature work in #562.
2. **Feasibility.** #459 follows and reports what physical devices, real assets and providers show.
   An asset that is missing and a device that is missing are separate reasons and are recorded
   separately.
3. **Foundations.** #461 (client types, action access) and #460 (routes) follow #458; #462
   (transport, paging, time) follows #461; #464 (search, deep links) follows #460 and #462.
4. **Map.** #463 commits the map port and its decision record after the physical probe in #459. It
   may link the #459 report instead of repeating it.
5. **Features.** Each one lands on its own, in the layers of `dependencies.json`.
6. **Acceptance.** #503, #504, #505 and #506, in that order.

## Who owns what

One issue writes each shared thing; the others consume it. This settles the overlaps that matter;
`dependencies.json` lists every issue's own files.

| Shared thing                                                                     | Owner                                | Boundary                                                          |
| -------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------- |
| Tabs, stacks, More registry                                                      | #460; #464 for deep links and search | A feature adds its own leaf and does not edit the root            |
| Generated types, action access                                                   | #461                                 | No second schema or role table                                    |
| Cookie transport, session, paging, reader days                                   | #462                                 | No feature issues its own `fetch` or stores a credential          |
| Map port; replay cursor                                                          | #463; #489                           | Fleet, trips, Find and zones consume them                         |
| Unit creation; settings; groups and import; deletion                             | #472; #485; #486; #492               | Four separate writers                                             |
| Camera controls and unit camera preferences                                      | #466                                 | Existing controls keep working                                    |
| Live stream, remote recording and its list                                       | #484                                 | The only owner of the recording routes; #466 changes none of them |
| Live walls                                                                       | #490                                 | Uses the connection lifecycle of #484                             |
| Event review; trip discussion and purpose                                        | #473; #481                           | An event by its ID, a trip by its `begin`                         |
| Media library and player; evidence and shares                                    | #465; #474                           | One media source and one cache                                    |
| SD inventory and stills; SD requests                                             | #475; #483                           | The same states, taken from the contract                          |
| Sensor history and calibration; trip charts; raw data; command history           | #496; #499; #500; #502               | One calibration writer, no command writer                         |
| Reports; dashboards; unit views                                                  | #467; #476; #491                     | View and run only                                                 |
| Zones: reading; editing                                                          | #469; #493                           |                                                                   |
| Drivers                                                                          | #468                                 | Assignments included; no card reader                              |
| Tachograph due lists; files and sync status; originals; export and unit tracking | #480; #488; #494; #497               | #497 owns `PUT` and `DELETE /v1/tacho/units/{id}`                 |
| Account; two-factor and deletion; invitation; passkeys                           | #470; #478; #479; #487               |                                                                   |
| Alarm preferences; native push                                                   | #495; #498                           | Preferences never claim push delivery                             |
| Mobile CI and test tooling                                                       | #457, #458, #505                     | A feature runs the scripts and does not redesign them             |

## Gates

Three kinds of proof are kept apart: Linux tests, hosted simulator screenshots and physical devices.
None stands in for another.

- **#459 and #463 deliver a committed report** in `evidence/`: the exact versions tested, what was
  observed, or why nothing could be. Each closes when every row has a real outcome, whether that is
  pass, fail, blocked or deferred.
- **A blocked platform is a result, not a gap in the paperwork and not a waiver.** It is recorded
  with its reason, the capability is not claimed on that platform, and what depends on it keeps its
  documented fallback or waits.
- **#503–#506 are the acceptance checks of the epic.** No feature pull request closes them.

| Issue | What it accepts                                                         |
| ----- | ----------------------------------------------------------------------- |
| #503  | The native capabilities on a real iPhone and a real Android phone       |
| #504  | Accessibility, system integration and performance                       |
| #505  | The final CI topology and its retained artifacts                        |
| #506  | Conformance to the contract at the base it accepts, and user acceptance |

**No mobile check is required on `main` by this plan.** Nobody has opted into a required mobile or
screenshot check, and a pull request cannot make one required: the ruleset is a repository setting
that only the repository owner changes. Until then a feature's proof is what its reviewer checks on
the pull request. #458 and #505 record the real check names for the owner to bind.

## Done when

- Every sub-issue of #562 is closed as completed, or as not planned with the reason written on it.
- #503 records the app on a physical iPhone and an Android phone against a demo fleet.
- Nothing listed as console-only in `decisions.md` appears in the app.
- #506 has repeated the operation audit on the `main` it accepts. A blocked or missing cell is named
  as such and is not called parity.
