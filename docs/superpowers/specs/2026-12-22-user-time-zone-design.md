# A person reads times in their own zone, over the organization's

Spec for #217. Nothing is implemented until this document is accepted. Size L, four steps. Step 3
needs a **database migration**; the others do not.

## How it works today

The issue assumes that screens follow the organization's zone. They do not.

- The console writes every time in the **browser's** zone (`apps/web/src/format.ts`), and so do its
  date pickers, chart axes and the files it saves. The organization's zone changes none of them.
- The server reads a named day (`2026-12-22`) in the **organization's** zone, `installZone()`: the
  day column of a report, a unit's trips, day counts and distance today, the bare-day filters of
  events, media and the audit log.
- So the two disagree for a person whose browser is in another zone: a day picked on screen and the
  day the server answers for start at different moments.
- An organization that never set a zone reads as `UTC`: `settingsFrom` in
  `apps/server/src/domain/settings/settings.ts` fills the missing row in, so nothing past it can tell
  "never set" from a deliberate `UTC`.
- A report's moments leave the server as `YYYY-MM-DD HH:mm` in **UTC**. The console converts them;
  the server's own CSV and Markdown (`POST /v1/reports/run?format=csv`) do not, and name no zone.
- A public dashboard link mixes two zones. The server cuts its days in the organization's zone, live
  or snapshot, and the page writes moments in the browser's.
- **There are no scheduled reports.** No job in `apps/server/src/jobs/` runs a report. The schedules
  that exist belong to alerts and already use the organization's zone.

## Decisions

Taken on the issue on 2026-12-22:

1. A person without a zone of their own sees the organization's when it has been set, else the
   browser's.
2. The "scheduled report" criterion becomes: alert schedules, daily caps and jobs do not move when a
   person sets a zone.
3. Alarm letters keep the organization's zone.
4. Tachograph days stay in the organization's zone.

## Which zone applies

**The reader's zone** is the first of these that exists:

1. the person's own zone;
2. the organization's zone, when a row for it is stored;
3. the zone the browser sent with the request;
4. `UTC`.

The server alone works it out and names the result in `me`. Once a client writes its times in that
zone, its screens and the days behind them follow one rule: the console from step 2, the mobile client
from step 4. The table is the state after all four steps, with "the reader's" meaning this zone.

| Surface                                                                                            | Zone                                               |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Moments, "today", pickers, day strips and chart axes on a signed-in screen, but for the rows below | the reader's                                       |
| Named days a person asks for: reports, dashboards, trips, day counts, events, media, the audit log | the reader's                                       |
| A unit's distance today                                                                            | the reader's                                       |
| CSV and Markdown of reports, the console's audit log and unit exports                              | the reader's, named in each time column's heading  |
| Report JSON                                                                                        | days in the reader's; moments stay UTC, same shape |
| Jobs, alert schedules, daily caps, an alert's trial over history, letters                          | the organization's, `UTC` when never set           |
| Tachograph days, weeks, due dates, the periods picked for them, an infringement's start            | the organization's, `UTC` when never set           |
| The tachograph export                                                                              | the organization's days, UTC file stamps, as today |
| MCP                                                                                                | the organization's, `UTC` when never set           |
| A public dashboard link                                                                            | days: the organization's; moments: the browser's   |
| A public clip link                                                                                 | the browser's                                      |
| SIM usage by day and by month                                                                      | UTC                                                |
| The story package and the incident package                                                         | as today: UTC stamps                               |
| Quiet hours                                                                                        | the zone stored with them                          |

Why the exceptions:

- **MCP.** A key does have a person behind it: it stores `ownerUserId`, and an answer already uses
  that person's units. The zone is a deliberate exception, like letters. A unit of measure only
  restates a number, while a zone changes which rows a day holds, so an owner changing a preference
  in the console would silently change the totals an agent's automation compares day to day.
- **Public links.** Everybody who opens a link gets the same totals, and a snapshot has its days
  fixed when it is made. Letting an anonymous request choose the zone would give each recipient other
  numbers. So the server does not read the browser's zone on `/v1/shared`, and a snapshot is taken in
  the organization's zone whoever makes it. The mix of zones on that page is what it is today.
- **Tachograph.** The compliance dialog names the zone it counts days in, so its default period and
  the start of an infringement are written in that zone too; a reader's clock beside them could put an
  infringement on a day the count does not. When a file arrived or a sync ran is an ordinary moment
  and follows the reader.
- **SIM usage.** The gateway counts bytes per UTC day and the hours are not stored, so these days
  cannot be cut again. The console says "UTC" beside them, in the unit's SIM usage tooltip.
- **Packages.** They are evidence that leaves the organization. The file names and the `start` and
  `end` of `index.csv` carry `Z`, the incident manifest names the organization's zone, and two people
  who download one package must get the same content.

## Behaviour

- Settings → You has "Time zone": the default, naming the zone it stands for now, or one from the
  picker Settings → General uses. The choice follows the person to every browser.
- Settings → General shows "Not set" while the organization has no zone, and says that people
  without a zone of their own then see their browser's and jobs run in UTC. Picking UTC there is a choice like any other.
- Two people running one saved report may get different daily totals, since their days begin at
  different moments. That is the point of the setting; the report page names its zone.
- The alert schedule editor names the zone schedules run in when the reader's differs, so nobody
  types their own local hours into it.
- Turning quiet hours on for the first time offers the reader's zone in place of the browser's.
- Pages before sign-in use the browser's zone.

## Design

**The browser's zone reaches the server in a header.** The console sends `X-Time-Zone` with the
browser's IANA zone on every call, from the one fetch helper in `apps/web/src/api/client.ts`. It
reads the zone once when the page loads, so a laptop that changes zone keeps one zone until a reload.
Every request whose answer depends on the reader's zone goes through that helper. What bypasses it
does not need the zone: the event stream, live video and frames, media files, and the download links
of the packages and the tachograph export, which keep their own zones.

- The name is one constant in `packages/contract/src/plain/`. A route row whose answer depends on the
  reader's zone is marked in the route table, and `openapi.ts` writes the optional header for it.
- The header is a hint from software and not a person's input. A zone the server's runtime does not
  know, or a missing header, counts as absent, so place 3 is skipped and `UTC` is left; a 400 would
  lock a person with a newer browser out of every screen. From step 2 the screen then shows UTC as
  well, because it takes the zone from `me`. In step 1 it still shows the browser's zone.
- It is read only for a signed-in person, the answer to a sign-in included, and only in place 3 of the
  order above. It is never stored.
- Rejected: a query parameter on each route, which every caller would have to remember; `window.tz`,
  which only the report engine reads and `runReport` drops today, and which this change leaves alone; a cookie, which would travel with public links and package downloads too;
  storing the browser's zone on sign-in, which goes stale and makes two browsers of one person fight.

**Unset is kept apart from UTC.** `Settings` keeps `timezone` as a string, `UTC` when no row is
stored, so jobs, letters and MCP do not change. It gains `timezoneSet: boolean`, true when the row
exists, also in the answers of `/v1/settings`; `SettingsPatch` does not take it. An install that stored `UTC` counts as set.

**Contract.** `me`, which sign-in answers too, gains:

- `readerTimezone`, always a zone: the result of the order above for this request (step 1);
- `organizationTimezone`, null when never set (step 1);
- `timezone`, the person's own, null when they have none (step 3).

`PUT /v1/auth/timezone` (step 3) takes `{ timezone }`, a zone or null, answers 400 for a zone the
runtime does not know, needs only a session and changes only the caller's row. It leaves no audit
row, as `PUT /v1/auth/measurement` leaves none.

**Server.** One function in `routes/` works out the reader's zone from the session, the settings and
the header, and the routes marked in the contract pass it down as an argument. The domain functions
that call `installZone()` for a named day take a zone instead; the report engine and the dashboards
take it per run, for the window and for "today". Jobs, MCP and public links pass the organization's.
An ambient "current zone" beside `currentOrg()` is rejected: a job or a shared helper that picked it
up by accident would be wrong without any error. `render()` takes the zone, converts the moments of a
CSV or Markdown file and names the zone in the heading, as it does with units.

**Storage.** A nullable `timezone` text column on `user`; null follows the order above. The table
already has its row-level security, so the migration is one `ADD COLUMN`. Keeping the value inside
the `appearance` or `measurement` JSON would avoid the migration and is rejected: the server never
reads inside a look, and a zone is not a unit of measure.

**Console.** `format.ts` holds `readerTimezone` the way it holds the measurement, and its formatters
are rebuilt when it changes. Saving a zone in Settings reads `me` again. A tab open elsewhere keeps
the old zone on screen until its next load, while the server already cuts days in the new one; that
short mismatch is accepted. The tachograph dialogs and the alert schedule editor use
`organizationTimezone`, `UTC` when it is null. About twenty files compute days with the local getters of
`Date` (`getHours`, `setDate`, `new Date('…T00:00:00')`), and those move to zone-aware helpers. The
arithmetic exists in `apps/server/src/reports/day.ts`, daylight saving included; it moves to
`packages/contract/src/plain/` and both sides import it. That puts these functions under Apache-2.0
instead of AGPL. No date library is added.

## Steps

Each is a pull request under 1500 lines that works alone.

1. **The server knows the reader's zone.** The header from the console, `timezoneSet`,
   `readerTimezone` and `organizationTimezone` on `me`, the zone as an argument on every named day,
   the server's CSV and Markdown, "Not set" in Settings → General. No migration. Screens still show
   the browser's zone, so screens and days agree after this step only where the organization never set
   a zone and the server knows the browser's. Everywhere else days are cut as they are today: in the
   organization's zone when one is set, in UTC when the header is missing or unknown.
2. **Screens read the reader's zone.** The shared day helpers and the console's formatters, pickers,
   charts and exports, the zone named on the report page, the note in the alert schedule editor, the
   zone offered for quiet hours, the organization's zone in the tachograph dialogs, "UTC" beside SIM
   usage. No migration. From here the console agrees with the server in the remaining cases too: a
   zone set by the organization, and a browser zone the server does not know, where both use UTC.
3. **A person overrides it.** The migration, the route, `timezone` on `me`, the row in Settings → You.
   It waits until no other migration is in progress.
4. **The mobile client follows.** It sends the phone's zone in `X-Time-Zone` on every call from
   `mobile/src/api/client.ts`, read once when the app starts, and writes times and names days in
   `me.readerTimezone`.

Until step 4 the mobile client stays as it is today: it writes times and names days in the phone's
zone (`mobile/src/lib/format.ts`) and sends no header. The server cuts its days in the organization's
zone, UTC when never set, and after step 3 in the person's own zone if they chose one, so its screens
and days can disagree until then.

## How it is checked

Step 1, server tests, a console test, and screenshots of Settings → General before and after at 1280px
and 375px:

- The console sends `X-Time-Zone` with the browser's zone on its calls, sign-in included, and Settings →
  General shows "Not set" when `timezoneSet` is false.
- With no zone stored and `X-Time-Zone: Asia/Tokyo`, an event at 20:00 UTC falls under the next day
  in a report, a dashboard, trips, day counts, events, media and the audit log, `me.readerTimezone` is
  `Asia/Tokyo`, and CSV and Markdown carry its Tokyo time with the zone in the heading.
- With a zone stored, `UTC` included, the header changes none of those answers.
- With no zone stored and no header, or one naming an unknown zone, the answers are 200,
  `me.readerTimezone` is `UTC` and days are cut in UTC. The screen is not checked here: it follows in
  step 2.
- A test walks the route rows marked as reading the reader's zone, so a new one cannot skip it.
- The header changes nothing on a public dashboard link, live or snapshot, in MCP, in SIM usage, in
  tachograph days or in a story or incident package.
- `GET /v1/settings` tells "never set" from a stored `UTC`.

Step 2, console tests, and screenshots before and after at 1280px and 375px:

- With `readerTimezone` other than the browser's, moments, "today", the pickers, the strip, the charts
  and the saved files all use `readerTimezone`. One case is a browser zone the server does not know:
  `readerTimezone` is `UTC` and the screen shows UTC.
- The tachograph dialogs and the alert schedule editor name and use the organization's zone, and `UTC`
  when it was never set, whatever `readerTimezone` is.
- A day of 23 hours and one of 25 begin and end correctly in the pickers, the strip and the charts.
- The picture baselines are taken again where times move: the run uses a UTC browser and the demo
  organization is in `Europe/Warsaw`.

Step 3, server and console tests, and the same screenshots:

- Two people, one in `America/New_York` and one in `Asia/Tokyo`, open the same event and see their
  own local date and time, and a report files it under each person's own day.
- An alert schedule, a daily cap, a letter, a tachograph day and an MCP answer to a key of that person
  are the same before and after the person sets a zone.
- A person who clears their zone sees the organization's, and the browser's when it has none.
- An unknown zone is refused with 400, and one person cannot change another's.

Step 4, mobile tests:

- Every call carries `X-Time-Zone` with the phone's zone.
- The app takes `readerTimezone` from `me`, and with the phone in another zone its times, its "today" and
  the days it asks for all use `readerTimezone`.

## Out of scope

Scheduled reports, a zone per unit or per group, a 12-hour clock, a zone for an MCP key, a zone
chosen by whoever opens a public link, SIM usage in any zone but UTC.
