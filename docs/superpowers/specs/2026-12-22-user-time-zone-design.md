# A person reads times in their own zone, over the organization's

Spec for #217. Nothing is implemented until the decisions below are accepted. Size L, three steps.
Step 2 needs a **database migration**; steps 1 and 3 do not.

## How it works today

The issue assumes that screens follow the organization's zone. They do not.

- The console writes every time in the **browser's** zone (`apps/web/src/format.ts`), and so do its
  date pickers, chart axes and the files it saves. The organization's zone changes none of them.
- The server reads a named day (`2026-12-22`) in the **organization's** zone: the day column of a
  report, a unit's trips and day counts, the bare-day filters of events, media and the audit log.
- So the two already disagree for a person whose browser is in another zone: a day picked on screen
  and the day the server answers for start at different moments.
- A report's moments leave the server as `YYYY-MM-DD HH:mm` in **UTC**. The console converts them;
  the server's own CSV and Markdown (`POST /v1/reports/run?format=csv`) do not, and name no zone.
- **There are no scheduled reports.** No job in `apps/server/src/jobs/` runs a report. The
  schedules that exist belong to alerts and already use the organization's zone.

## Decisions for the maintainer

1. **What a person without a zone of their own sees.** The issue says the organization's. An
   organization that never set one reads as `UTC`, so on upgrade its screens would move from
   correct local times to UTC. Recommended: the person's zone, else the organization's when it has
   been set, else the browser's, as today. The alternative, always the organization's, is simpler
   and needs a release note telling every install to set its zone first.
2. **"A scheduled report still runs at the organization's time".** Recommended: replace it with what
   can be checked now, that alert schedules, daily caps and jobs do not move when a person sets a
   zone. Building scheduled reports is a separate feature and a separate issue.
3. **Alarm letters.** They go to one person but a job writes them. Recommended: they keep the
   organization's zone, because the issue lists screens, reports and exports only.
4. **Tachograph days.** Recommended: driving and rest days, weeks and download due dates stay in
   the organization's zone, which the compliance answer already names. Two people must not see
   different infringements for one driver.

## Behaviour, with the recommendations

- Settings → You has "Time zone": the organization's (the default, naming the zone) or one from the
  picker Settings → General uses. The choice follows the person to every browser.
- Every moment on a signed-in screen is written in the reader's zone, and "today", day pickers,
  day strips, chart axes and midnight marks use the same zone.
- A named day in a request from a person means that day in their zone: reports, dashboards, trips,
  day counts, events, media and the audit log. `window.tz` in a report spec still wins.
- Exports follow the reader and name the zone in the heading of each time column, those written by
  the server too. JSON does not change: it is what scripts and the console parse.
- Two people running one saved report may get different daily totals, since their days begin at
  different moments. That is the point of the setting; the report page names its zone.
- The organization's zone stays for jobs, alert schedules and caps, letters, tachograph days, the
  incident package's manifest and MCP keys, which have no person behind them.
- The alert schedule editor names the organization's zone when the reader's differs, so nobody
  types their own local hours into it.
- A public share page has no reader the server knows and stays in the browser's zone.
- Quiet hours keep the zone stored with them. Turning them on for the first time offers the
  reader's zone in place of the browser's.

## Design

**Storage.** A nullable `timezone` text column on `user`; null follows the organization. The table
already has its row-level security, so the migration is one `ADD COLUMN`. Keeping the value inside
the `appearance` or `measurement` JSON would avoid the migration and is rejected: the server
never reads inside a look, and a zone is not a unit of measure.

**Contract.** `me` gains `organizationTimezone` (null when never set) in step 1 and `timezone`
(null when the person has none) in step 2. `PUT /v1/auth/timezone` takes `{ timezone }`, a zone or
null, answers 400 for a zone the runtime does not know, needs only a session and changes only the
caller's row. It leaves no audit row, as `PUT /v1/auth/measurement` leaves none.

**Server.** Routes work out the reader's zone and pass it down as an argument. Jobs and MCP go on
passing the organization's. An ambient "current zone" beside `currentOrg()` is rejected: a job or a
shared helper that picked it up by accident would be wrong without any error.

**Console.** `format.ts` holds the zone the way it holds the measurement, and its formatters are
rebuilt when the zone changes. About twenty files compute days with the local getters of `Date`
(`getHours`, `setDate`, `new Date('…T00:00:00')`), and those move to zone-aware helpers. The
arithmetic exists in `apps/server/src/reports/day.ts`, daylight saving included; it moves to
`packages/contract/src/plain/` and both sides import it. That puts these functions under Apache-2.0
instead of AGPL. No date library is added.

## Steps

Each is a pull request under 1500 lines that works alone.

1. **Screens read the organization's zone.** The shared day helpers, `organizationTimezone` on `me`,
   and the console's formatters, pickers, charts and exports. No migration. It fixes the
   disagreement between screens and reports described above.
2. **A person overrides it.** The migration, the route, the row in Settings → You, the reader's zone
   in every named day and in the server's CSV and Markdown, the note in the alert schedule editor.
   It waits until no other migration is in progress.
3. **The mobile client follows.** It writes times and names days in the phone's zone today
   (`mobile/src/lib/format.ts`) and takes the zone from `me`.

## How it is checked

- Two people, one in `America/New_York` and one in `Asia/Tokyo`, open the same event and see their
  own local time and date: a console test, and screenshots at 1280px and 375px.
- The same event falls under each person's own day in a report, and CSV and Markdown carry their
  times with the zone in the heading, from the console and from the server.
- An alert schedule, a daily cap and a letter give the same result before and after a person sets a
  zone.
- A person who sets nothing sees the organization's zone, and the browser's when it has none.
- A day of 23 hours and one of 25 begin and end correctly in the pickers, the strip and the charts.
- An unknown zone is refused with 400, and one person cannot change another's.
- The picture baselines of the console are taken again if step 1 moves the times in them: the run
  uses a UTC browser and the demo organization is in `Europe/Warsaw`.

## Out of scope

Scheduled reports, a zone per unit or per group, a 12-hour clock, a zone for an MCP key.
