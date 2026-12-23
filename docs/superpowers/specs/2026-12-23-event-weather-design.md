# The weather an event happened in

Issue: https://github.com/assettrackhq/routly/issues/282, first wave of issue 29, including the
decision comment of 2026-12-23. Size M: an estimated 900 to 1,100 changed lines without generated
files. The spec, the code and the one database migration land together in pull request 318.

## Goal

A person who opens an event sees the temperature and the precipitation at its place and time, and
whether ice was likely. The values are stored on the event once and never asked for again.

## Decisions

1. **The source is MET Norway's Locationforecast 2.0.** It is free and a fleet may use it.
2. **It is off until the owner sets `FS_WEATHER_CONTACT`.** Setting it is how the owner accepts MET
   Norway's terms, which must be "read, understood and accepted by a human in authority". The deploy
   guide says so beside a link to them.
3. **An event that arrives more than an hour late keeps no weather.** The source documents no past
   hours, so events read later from the SD card stay empty.
4. **The migration goes in with this issue**, in pull request 318.

Rejected: Open-Meteo. It has past hours, but its free API is for "non-commercial purposes", so each
install would need a paid key or its own server.

### The source's terms

Read on 2026-12-23: [terms](https://api.met.no/doc/TermsOfService) (revision of 2026-11-05),
[FAQ](https://api.met.no/doc/FAQ), [licence](https://api.met.no/doc/License),
[status codes](https://api.met.no/doc/StatusCodes) and
[Locationforecast](https://api.met.no/weatherapi/locationforecast/2.0/documentation).

| Term           | What it asks                                                                     |
| -------------- | -------------------------------------------------------------------------------- |
| Commercial use | allowed, "even for commercial use"                                               |
| Licence        | NLOD 2.0 and CC BY 4.0: credit, a link to the licence, changes named             |
| Rate           | below 20 requests a second for the application, all installs together            |
| Repeats        | never before `Expires`; every 30 minutes in the Nordics, every 3 hours elsewhere |
| Refresh        | `If-Modified-Since` with the previous `Last-Modified`                            |
| 429            | "limit traffic immediately"                                                      |
| 403            | a missing or prohibited User-Agent, or a blocked client                          |
| User-Agent     | the application, its version and a contact; a fake one is abuse                  |
| Position       | at most four decimals                                                            |
| Schedule       | spread evenly, never on the hour                                                 |

## Behaviour

- **When.** A job looks every minute for events with a usable position, no weather and an
  `occurredAt` inside the cutoff. Ingest does not wait for it: an outside service must not slow or
  fail a batch. The weather shows on the event soon after it arrives.
- **Usable position.** The rule reports already use to place an event: both numbers present, on the
  globe and not 0, 0. Any other event is never looked up.
- **Which hour.** The forecast step that contains `occurredAt`, chosen by its timestamp and never by
  its index. If the reply starts later than that, its first step is used, provided it starts within
  the cutoff after the event. The step's own time is stored and shown, so the difference is visible.
  A step without `next_1_hours` gives no weather.
- **Cutoff.** `FS_WEATHER_CUTOFF_MINUTES`, 60 by default and at most 60. An older event is never
  looked up.
- **Switching it on.** The cutoff is the only bound in time: a run does not ask whether an event was
  stored before `FS_WEATHER_CONTACT` was set. The first runs after that therefore also fill the
  events already stored whose `occurredAt` is inside the cutoff, at most an hour back, and send
  their positions. Older events stay empty and their positions are never sent.
- **Empty is not "no ice".** An event without weather has `weather: null`. The console says the
  weather is not known, and a report leaves the cells blank.
- **Ice risk.** Stored with the values: true when the temperature is from `FS_ICE_MIN_C` (-3) to
  `FS_ICE_MAX_C` (1) and precipitation is at least `FS_ICE_PRECIPITATION_MM` (0.1). Changing a
  threshold affects new events only, because the event keeps what was said at the time. These
  numbers are a judgement, not from a standard. It is called a risk everywhere: it is worked out
  from a forecast model for an area, not measured on the road.

## Traffic

Requests are caused by events, not by a timetable, so nothing is refreshed ahead of need and there
is no peak on the hour. Every number below is a limit in `config/`.

### Rate

- One request at a time for the whole install, at least `FS_WEATHER_GAP_MS` apart: 2,000 by default,
  and the server refuses to start below 1,000. The gap is kept across organisations.
- At most `FS_WEATHER_PER_RUN` requests (30) for an organisation in one run, so a burst in one does
  not hold up the others for long.
- A request ends after 10 seconds. A stopping server ends the run between requests.

One install therefore stays at or under half a request a second at the default gap, and at or under
one a second at the smallest. **An install cannot see the others**, so the shared limit of 20 a second
is not guaranteed by this: about 40 installs at the default gap, or 20 at the smallest, would have to
run at their full rate at the same moment to reach it. Before that is realistic, the maintainer
has to ask MET Norway for the special agreement its terms describe.

### Queue

The events themselves are the queue, so nothing waits in memory. A run reads at most
`FS_WEATHER_QUEUE` of them (500), oldest first, because those reach the cutoff first. It fills what
the cache can answer, then makes requests for the rest, one for each square. What is left waits for
the next run. When a burst is larger than an hour of runs can serve, the events past the cutoff stay
empty, and the log says how many were left waiting.

### Cache

- A reply is kept for a square of two decimals, about a kilometre, and serves every event in it. It
  holds nothing about an organisation, so all of them share it.
- **Lifetime:** until `Expires`, but never less than `FS_WEATHER_KEEP_MINUTES`: 180 by default and
  at least 180, so no setting breaks the three-hour rule outside the Nordics. A missing, unreadable or past
  `Expires` gives that minimum. One more than 24 hours ahead counts as 24 hours.
- **Refresh:** after its lifetime a reply is asked for again with `If-Modified-Since`, and only when
  an event needs it. A 304 renews it by the same rule. Once 24 hours have passed since it was
  downloaded in full, the next request asks for the whole reply again.
- **Size:** at most `FS_WEATHER_SQUARES` squares (2,000), each cut to the steps of its first 48
  hours. Expired ones go first. When all are still live, no new square is asked for until one
  expires: dropping a live one would lead to a repeat before `Expires`.
- **"Nothing here":** a 400, 404 or 422 is kept for the minimum lifetime too, so that square is not
  asked again every minute.
- **Restart:** the cache is in memory, so a restart can repeat a request before `Expires`, only for
  squares with an event of the last hour. A table for it is not worth a second migration.

### Failure

A failure pauses the source for the whole install, not only for the event that met it:

| Answer                              | Pause                                                 |
| ----------------------------------- | ----------------------------------------------------- |
| 429                                 | 15 minutes, doubled each time in a row                |
| 403                                 | 6 hours at once: the contact or the client is refused |
| 5xx, a timeout, an unreadable reply | 5 minutes, doubled each time in a row                 |

Failures in a row are counted together, whatever their kind.
No pause is longer than 6 hours, except that a longer `Retry-After` is honoured. The first request
after a pause is a single one, and only a success returns to the normal rate. Events that pass the
cutoff during a pause stay empty. A 203 means the product version is deprecated: its values are
used, and a warning is logged.

The log has the host, the status and the length of the pause, never the contact or a position.

## What is sent out

- **The address.** One fixed HTTPS host. Only the server calls it, so MET Norway sees the server's IP
  address and never a reader's.
- **The position**, cut to two decimals. No unit, event, company or time. Once the contact is set,
  this includes the positions of events stored before that, back to the cutoff.
- **The User-Agent:** `Routly/<server version> <contact>`.
- **The contact.** `FS_WEATHER_CONTACT` is trimmed and must be one email address or one `https://`
  address, printable ASCII with no spaces or line breaks, at most 200 characters, and not at a
  reserved example domain. Anything else stops the server at start with an error that names the
  variable and not its value. Nothing is built in, so an install never speaks in this project's name.
- **The list of outgoing calls** in `docs/agents/trust.md` gets a row: MET Norway, the rounded
  position of an event at most an hour old, off while `FS_WEATHER_CONTACT` is empty (the default).

## Storage: one migration

Five nullable columns on `event`, no default, and the migration fills nothing. The table already has
its organisation policies, so there is no new one:

| Column             | Type             | Holds                            |
| ------------------ | ---------------- | -------------------------------- |
| `weather_at`       | timestamp        | the start of the forecast step   |
| `temperature_c`    | double precision | air temperature at 2 m           |
| `precipitation_mm` | double precision | the amount in the hour from then |
| `ice_risk`         | boolean          | the flag as it was worked out    |
| `weather_source`   | text             | whose data it is, for the credit |

Columns rather than keys in `detail`: `detail` mixes what the camera sent with the server's own
marks, such as `byAlert`, and has no schema, while reports filter, group and average these values in
SQL. The job uses the existing index on `occurred_at`. The file is number 0054, the next free one
today, and is generated again if `main` takes that number first.

## Where it shows

The raw columns never leave the server. One function in `domain/events` turns them into the
`weather` object or null, and every answer that carries an event uses it: the card, the event made
from a recording, and the incident package.

- **Contract.** `weather` on `eventRow` has `at`, `temperature`, `precipitation`, `iceRisk` and
  `credit`. No new route and no new MCP tool, so the README's tool count stays.
- **Event card in the console.** One line with the temperature, the precipitation and the hour, and
  an "Ice risk" badge when the flag is set. Temperature follows the reader's unit.
- **Incident package.** `report.json` has the same `weather` object with its credit, or null. The
  credit is inside the manifest, so the digest covers it.
- **Reports.** The events source gains temperature, precipitation and ice risk (yes, no, blank), so
  a report can be grouped by ice risk. Temperature is not additive and gets a column shape of its
  own, `celsius`. These fields are loaded only for a report that names one, so no answer holds the
  values without the credit.
- **MCP.** The event tools return the same object, with the temperature in the key owner's unit.
  `mcp/measureReport.ts` converts only `km` and `kmh` today, so it learns `celsius` for cells,
  headings and filter values in both directions, as do the console's report cells and filters.

### Credit

The text is "Based on data from MET Norway", with links to the source and to CC BY 4.0. "Based on"
says that the values were processed. It is an object of `text`, `source` and `licence`, written once
in the contract, and it travels with the data:

| Where                                       | How                                          |
| ------------------------------------------- | -------------------------------------------- |
| event card                                  | under the weather, with both links           |
| event answers over HTTP and MCP             | `weather.credit`                             |
| incident package                            | `event.weather.credit` in `report.json`      |
| report answers over HTTP and MCP            | `credits`, a list, empty without weather     |
| report and dashboard pages, shared ones too | under the report, from `credits`             |
| CSV and Markdown exports                    | a last line with the text and both addresses |

A report has the credit when its spec names a weather field anywhere: a column, a group, a metric or
a filter.

## Done when

1. An event received within the cutoff gets the values of the step holding its `occurredAt`, not of
   the time it arrived. Test with a stub server and an event that is 40 minutes late.
2. An event older than the cutoff, or without a usable position, stays null and causes no request.
   An event stored before the contact was set follows the same rule: inside the cutoff it is
   filled, past it never. Test.
3. An event that has weather is never looked up again, and reading events, reports, MCP or a package
   makes no outside request. Test that counts requests.
4. The flag is true and false on each side of every threshold. Test.
5. With `FS_WEATHER_CONTACT` empty nothing is requested. A malformed one stops the start, and the
   error does not repeat it. Test.
6. Two events in one square make one request, also from two organisations, with the User-Agent
   above. Test.
7. Requests keep the gap and the cap per run, across organisations. Test with a fake clock.
8. The lifetime holds for a normal, missing, past and far `Expires`; a refresh sends
   `If-Modified-Since`; a full cache of live squares asks for nothing new. Test.
9. 429, 403, 5xx and a timeout each pause every organisation for the time above, the pause doubles
   and ends with a success, and the log has neither the contact nor a position. Test.
10. The event card shows the weather, the badge, the unknown state and the credit. Screenshots before
    and after at 1280px and 375px, in both themes.
11. `report.json` has the weather with its credit, its digest can be computed again from the file,
    and no raw weather column is in it. Test.
12. A report shows, filters and groups by the new fields, and its answer, page and both exports have
    the credit. A report without them has none. Test.
13. MCP returns the weather and a report's temperatures in the key owner's unit, and reads a filter
    in that unit. Test.
14. The commands under "Commands" in `AGENTS.md` pass, and CI is green.

## Out of scope

- Weather for events later than the cutoff, whenever they were stored.
- Ice risk as an alert condition: alerts run at ingest, before the weather is known.
- The unit pane, map layers and weather warnings (other items of issue 29).
- Showing it in the mobile client. The answers it reads carry the credit for when it does.

## Not checked

- MET Norway's API was not called: its terms ask for a person's acceptance first. The first real
  reply should be looked at for three things its documentation does not say: whether it can start
  before the current hour, how far `next_1_hours` reaches outside the Nordics, and whether a 304
  carries a new `Expires`. The design holds either way.
- MET Norway documents no `Retry-After` and no length for a pause, so the pauses are a judgement.
