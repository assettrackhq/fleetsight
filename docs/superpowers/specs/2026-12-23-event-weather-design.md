# The weather an event happened in

Issue: https://github.com/assettrackhq/routly/issues/282, first wave of issue 29. Size M: an
estimated 700 to 900 changed lines without generated files, in one pull request. It needs one
database migration.

## Goal

A person who opens an event sees the temperature and the precipitation at its place and time, and
whether ice was likely. The values are stored on the event once and never asked for again.

## Two decisions for the maintainer

### 1. The source

No free source found gives past hours and allows commercial use. Events that reach the server late
need the first; a fleet needs the second.

|                      | MET Norway Locationforecast 2.0            | Open-Meteo, free API            | Open-Meteo, paid key       |
| -------------------- | ------------------------------------------ | ------------------------------- | -------------------------- |
| Commercial use       | yes, "even for commercial use"             | no, "non-commercial purposes"   | yes                        |
| Data licence         | NLOD 2.0 and CC BY 4.0                     | CC BY 4.0                       | CC BY 4.0                  |
| Past hours           | none documented, "current forecasts" only  | yes, `past_days` up to 92       | yes                        |
| Limit                | 20 requests/s per application, all installs together | 10,000 calls a day    | by plan, from 1M a month   |
| Identification       | User-Agent with a contact; 403 without one | none stated                     | API key, own host name     |
| Coverage             | worldwide; finest in the Nordics           | worldwide                       | worldwide                  |
| Credit               | credit, licence link, changes named; may be on a separate page | a link next to the data | the same     |

Read on 2026-12-23: MET Norway's [terms](https://api.met.no/doc/TermsOfService) (revision of
2026-11-05), [FAQ](https://api.met.no/doc/FAQ), [licence](https://api.met.no/doc/License),
[crediting](https://www.met.no/en/free-meteorological-data/Licensing-and-crediting) and
[Locationforecast](https://api.met.no/weatherapi/locationforecast/2.0/documentation); Open-Meteo's
[terms](https://open-meteo.com/en/terms), [licence](https://open-meteo.com/en/licence),
[pricing](https://open-meteo.com/en/pricing) and [API](https://open-meteo.com/en/docs).

**Recommended: MET Norway.** It costs nothing and a fleet may use it. The price is the cutoff: an
event that arrives more than an hour late has no weather, and says so. Events read later from the SD
card therefore stay empty.

**The alternative: Open-Meteo with the install's own paid key**, or its server self-hosted (AGPLv3).
Late events get their weather and the cutoff can be days. Installs without a key have no weather at
all. The table, the contract and the console are the same for both, so this choice changes the
adapter, the settings and the default cutoff only, and a second source can follow later.

### 2. Who accepts MET Norway's terms

The terms must be "read, understood and accepted by a human in authority", and the FAQ says this
cannot be delegated to an AI. An agent's reading of them is not acceptance. They also ask for
contact details in every request and do not say whose, for software many companies install.

**Recommended:** the lookup is off until the owner sets `FS_WEATHER_CONTACT`, an email or a website
that goes in the User-Agent. The deploy guide links to the terms beside it and says that setting it
accepts them. No contact is built in, so an install never speaks in this project's name. The limit
is still counted over all installs of the application, which a person may want to raise with MET
Norway before wide use.

## Behaviour

- **When.** A job looks every minute for events with a position, no weather and an `occurredAt`
  inside the cutoff. Ingest does not wait for it: an outside service must not slow or fail a batch.
  The weather shows on the event soon after it arrives.
- **Which hour.** The forecast step that contains `occurredAt`. If the reply starts later than that,
  its first step is used, provided it starts within the cutoff. The step's own time is stored and
  shown, so the difference is visible. The step is chosen by its timestamp, never by its index.
- **Cutoff.** `FS_WEATHER_CUTOFF`, in minutes, 60 by default. An event older than that is never
  looked up. Events from before the feature stay empty.
- **Empty is not "no ice".** An event without weather has `weather: null`. The console says the
  weather is not known, and a report leaves the cells blank.
- **Ice risk.** Stored with the values: true when the temperature is from `FS_ICE_MIN_C` (-3) to
  `FS_ICE_MAX_C` (1) and precipitation is at least `FS_ICE_PRECIPITATION_MM` (0.1). Changing a
  threshold affects new events only, because the event keeps what was said at the time. These
  numbers are a judgement, not from a standard. The flag is called a risk everywhere: it is worked
  out from a forecast model for an area, not measured on the road.
- **Failure.** A failed request stores nothing and is tried again until the cutoff. A 403 or a 429
  ends that run and is logged with the host, never with coordinates.

## What is sent out

The position rounded to two decimals, about a kilometre, and the contact. No unit, event or company
name. The model's grid is 2.5 km at its finest, so rounding costs little and lets events near each
other share one request. A reply is kept until its `Expires` time and used for every event in that
square; it holds nothing about an organisation, so all of them share it. Requests go one at a time,
as the geocoder's do. The list of outgoing calls in `docs/agents/trust.md` gets a row.

## Storage: one migration

Five nullable columns on `event`, no default, no backfill, no new table and so no new policy:

| Column              | Type             | Holds                             |
| ------------------- | ---------------- | --------------------------------- |
| `weather_at`        | timestamp        | the start of the forecast step    |
| `temperature_c`     | double precision | air temperature at 2 m            |
| `precipitation_mm`  | double precision | the amount in the hour from then  |
| `ice_risk`          | boolean          | the flag as it was worked out     |
| `weather_source`    | text             | whose data it is, for the credit  |

Columns rather than a key in `detail`: `detail` is what the camera sent, and reports read these in
SQL. The job uses the existing index on `occurred_at`. The next free number today is 0054; the file
is generated just before the pull request leaves draft, because issues with a migration run one at a
time.

## Where it shows

- **Contract.** `eventRow` gains `weather`: `at`, `temperature`, `precipitation`, `iceRisk` and
  `source`, or null. No new route and no new MCP tool, so the README's tool count stays.
- **Event card in the console.** One line with the temperature, the precipitation and the hour, and
  an "Ice risk" badge when the flag is set. Temperature follows the reader's unit.
- **Reports.** The events source gains temperature, precipitation and ice risk (yes, no, blank), so
  a report can be grouped by ice risk. The temperature needs a column shape of its own to be
  converted.
- **MCP.** The event tools return the same object, with the temperature in the key owner's unit.
- **Credit.** "Based on data from MET Norway", with links to the source and to CC BY 4.0, under the
  weather on the card, under a report that has a weather column, in that report's exports and shared
  pages, and in the `source` field for MCP. "Based on" states that the values were processed.

## Done when

1. An event received within the cutoff gets the values of the step holding its `occurredAt`, not of
   the time it arrived. Test with a stub server and an event that is 40 minutes late.
2. An event older than the cutoff stays null and causes no request. Test.
3. An event that has weather is never looked up again, and reading events, reports or MCP makes no
   outside request. Test that counts requests.
4. The flag is true and false on each side of every threshold. Test.
5. With `FS_WEATHER_CONTACT` empty nothing is requested. Test.
6. Two events in one square before `Expires` make one request, and its User-Agent has the contact.
   Test.
7. The event card shows the weather, the badge, the unknown state and the credit. Screenshots before
   and after at 1280px and 375px, in both themes.
8. A report shows and groups by the new fields, and its export has the credit. Test.
9. MCP returns the weather in the key owner's unit. Test.
10. The commands under "Commands" in `AGENTS.md` pass, and CI is green.

## Out of scope

- Weather for events later than the cutoff, and for events stored before this ships.
- Ice risk as an alert condition: alerts run at ingest, before the weather is known.
- The unit pane, map layers and weather warnings (other items of issue 29).
- The mobile client, which would need the credit too.

## Not checked

- MET Norway's API was not called: its terms ask for a person's acceptance first. Whether a reply
  can start before the current hour is not documented. The design holds either way, but the first
  real reply should be looked at.
- One request to Open-Meteo's free API, for a city centre, returned the past hours it documents.
- The prices of Open-Meteo's plans.
