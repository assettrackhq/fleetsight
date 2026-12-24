# Scope

Routly is the single-tenant end of the product. The hosted edition is built for a
reseller above a fleet manager above fifty vehicles, with the isolation, the partner screens and the
mail relay that implies. This repository keeps one install, and spends what it saves on the
things a small fleet actually asks for: a map, a card for every event an alert asks for, a report
it can ask its own questions with, footage off the card, and an agent that can do all of that in a
conversation.

It is sized for a van and up. Ten or so vehicles fit a 100 GB disk at the default ninety-day
retention (see "What the server needs" in the README), with clips and tachograph files optionally
kept in an S3-compatible bucket; nothing here counts vehicles or gates on them.

## Kept

| Screen        | What it is for                                                                    |
| ------------- | --------------------------------------------------------------------------------- |
| Sign-in       | A passkey, or a password and then a six-digit code when two-step is on.           |
| Monitoring    | The map and the unit list, one beside the other: who is moving, idling, off air.  |
| Units         | A unit's own page — its track, its trips, its camera, its last day.               |
| Events        | Cards, filtered by day, type, severity and review state.                          |
| Event detail  | The clip, the position, who it belongs to and what was done about it.             |
| Live          | What a camera sees right now, and a recording started from the tile.              |
| Media library | Every clip the server holds, found by unit and day and watched again.             |
| Reports       | The three templates, plus a saved question of the owner's own making.             |
| History       | Footage pulled off the card: what was asked for, and where each request stands.   |
| Drivers       | Who drives for the fleet, their cards and keys, and who drove which vehicle when. |
| Tachograph    | Card and vehicle unit files: what is due, what was filed, what matched nothing.   |
| Settings      | The fleet's name, zone and units, retention, sharing, people, keys, the theme.    |

A unit is whatever reports to the gateway: a camera over JT/T 808, a Howen recorder, or a Teltonika
tracker with no video at all. They share one map, one set of parameter names and one report, and a
screen that needs video simply has nothing to show for a tracker.

Fifty-nine Postgres tables. Every one but `organization` carries an `org_id`, and this install holds one organization.

Three roles (owner, operator, viewer) are answered from one table of twenty-seven actions. Video is the
sensitive thing here, so a viewer watches and takes no copy, an operator works the fleet, and only
an owner hands out access or changes the install. Drivers and their tachograph files are personal
data, so a viewer sees neither. People arrive by an invitation link with a code, which the
server mails when the install has been given a relay and the inviter hands over otherwise.

**Tachograph files are kept, not downloaded.** A driver card or vehicle unit file arrives by upload
or from Teltonika TachoSync, is stored byte for byte, checked for its signature and matched to a
driver or a vehicle. Due dates (28 days for a card, 90 for a vehicle unit) are an estimate from the
last day a counted download covers, a daily job mails a reminder, a period exports as a ZIP, and a
driver's infringements are read from their card files on request. No tachograph file is deleted
automatically.

**Agents are a first-class caller, not an add-on.** An API key carries a role through the same
action table, and `/v1/mcp`, or `routly mcp` over stdio, answers fifty-two tools on it: the
fleet, the cards, trips, sensors, reports and dashboards, and the writes that go with them. Drivers
and tachograph files are not among them: no key holds a driver or tachograph action. A key
cannot sign in to the console, cannot create keys, manage people or delete footage whatever role it
carries, and every write it makes is a
row in the same audit log a person's writes land in.

## Cut, and why

**Multi-tenancy.** No tenant administration, no isolation check, no act-as. One install serves one
owner: every table carries an `org_id`, and in this edition it always names the same organization.

**The partner contour.** Clients, users, usage, audit-as-a-product: four screens that exist so a
distributor can resell. A distributor is not installing this repository.

**Mail, except a few letters.** `FS_SMTP_URL` and `FS_MAIL_FROM` buy an invitation that arrives by
itself, a link to set a forgotten password or to confirm a new sign-in email (both with
`FS_CONSOLE_URL` too), the letter an alert's email action writes to the people and addresses it names, and the tachograph reminder. `infra/mail.ts`
hands a letter to a relay and never throws. Everything else the spec
meant to send a letter about is a state in the console instead: a request's status in History, a
report's last-run time, the connectivity line on a unit. A person
chooses which alarms reach them, not how they are mailed, and there are no mailed reports; empty
variables switch the letters off and
leave the install exactly as it was. `docs/02-architecture.md` describes how.

**Driver scoring.** Who is costing money answers a question an owner with a handful of drivers
already knows the answer to. Zones are in: the `zone` table, the engine's geofence visits, the
`zone visits` report source and the zone tools over MCP. Alerts are in too: an install starts with
none, every event is kept as a record, and only an alert a person or an agent made puts one on the
board, mails it, pushes it or shouts it, for speed, trips, idling, stops, camera health, events and
sensors. An alert can be tested over a unit's stored history before it is trusted, a camera
trigger excepted since a camera keeps no history of its health.

**Evidence holds, redaction, signed export bundles.** A clip locked past retention, faces blurred,
an export an insurer can verify. This is what a works council or a claims department asks for, and
each one is a product of its own.

**Scheduled reports as files.** A report is answered on request, and saved as a question rather than
as last month's PDF. Export is a download the person asks for, not a job that mails itself.

**ClickHouse, Redis, a queue.** At a gigabyte or so of clips per vehicle per month the disk is the
default storage layer, or an optional S3-compatible bucket when `FS_S3_BUCKET` is set; one Postgres
is the database. Retention runs on an interval in the same process, and a backup is `pg_dump` run as
a superuser plus the media folder or bucket: row-level security is forced, so a role without
`BYPASSRLS` dumps no rows.

## Not a limitation, a different product

Everything above exists in the hosted edition. This repository is not a trial of it and has no upgrade nag: it
is the same gateway and the same wire contract, so an install that outgrows one owner is a migration
of data, not a rewrite of the cameras.
