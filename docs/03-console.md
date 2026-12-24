# The console, the wire and who may do what

## The console

| Screen         | What it answers                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Monitoring** | the fleet on a map or in a table, same filters either way, selection and view kept in the URL so a view is a link                           |
| **Unit**       | one vehicle's day — the track, its trips and who drove them, sensors, events, live, and what its SIM has spent                              |
| **Tasks**      | alarms as a board with four states, a comment thread per card, and a listing of everything else that was kept                               |
| **Video**      | a live wall of up to sixteen tiles under named layouts, a library of every clip the server holds, and what is still on the camera's SD card |
| **Dashboards** | widgets over the report sources, from templates or built by hand, shared by link or printed                                                 |
| **Reports**    | trips, utilisation and camera health over a window: read on screen, saved to run again, or taken as CSV or Markdown                         |
| **Objects**    | zones, groups of zones and units, drivers with their cards and assignments, and the tachograph archive                                      |
| **Settings**   | the install's connection details, units, sensor templates, alerts, people, share links, API keys, the audit log                             |

A unit is any device the gateway takes: a camera, a Howen recorder or a Teltonika tracker. A
tracker has no video, so Video and the live tile have nothing for it; everything else (the map,
trips, sensors, its own events, reports, alerts) reads the same for both.

The tachograph archive, under Objects, has four tabs, each for an owner or an operator only:

| Tab                | What it answers                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| **Due**            | every tracked vehicle unit and driver card, the last day covered and the estimated next due date   |
| **Files**          | every file as filed, its signature state and coverage, the original byte for byte                  |
| **Unmatched**      | files whose VIN or card number names nobody yet, waiting for a person to assign them               |
| **Drivers' cards** | each driver's cards and expiry, their indicative infringements, and the driver's own copy of files |

Files are uploaded by dropping `.ddd` files anywhere on the screen, or imported hourly from
Teltonika TachoSync once a company is linked. Export takes a period as a ZIP, named
`<kind>_<id>_<date>.ddd`, with a list of the days no file covers.

A clip leaves the install two ways and no other: a signed-in download, or a share link with a
password shown once and an end date. The app serves the bytes itself, with Range so a browser can
seek, because a session cookie decides who may see a clip and a web server handing out files cannot
check one.

## The wire

| Protocol      | What it carries                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| **JT/T 808**  | registration, heartbeats, positions, alarm flags, and the commands a camera is sent                       |
| **JT/T 1078** | live video and playback over the gateway's own TCP ports, turned into HLS the browser plays               |
| **T/JSATL12** | the ADAS and driver-monitoring alarms that carry an attachment, uploaded to the gateway's attachment port |
| **Howen**     | a Howen recorder's status and alarms on its own H-protocol, at `FS_HOWEN_ADDR`                            |
| **Teltonika** | a tracker's AVL records over Codec 8, 8 Extended and 16 on port 5027, and Codec 12 text commands          |

The gateway is the Go service in [`gateway/`](../gateway/README.md), built into an image of its own
on the protocol libraries [jt808](https://github.com/assettrackhq/jt808),
[howen](https://github.com/assettrackhq/howen) and
[teltonika](https://github.com/assettrackhq/teltonika). It posts signed batches to
`/v1/ingest`; everything behind that endpoint is in this repository. Positions land raw in
`telemetry`, then go through the embedded
[fleet-telematics-engine](https://github.com/assettrackhq/fleet-telematics-engine), which is what a
trip, a stop and the monitoring columns are computed from — this repository configures that engine
and does not repeat its arithmetic. Three timer jobs run beside it in the same process: the
engine's interval sweeps, retention, and the queue that hands SD pulls to the gateway one camera
at a time.

## Webhooks

An alert's webhook action posts the firing as JSON, signed the way
[Standard Webhooks](https://www.standardwebhooks.com/) describes, so any of its libraries verifies it:

| Header              | What it holds                                                                     |
| ------------------- | --------------------------------------------------------------------------------- |
| `webhook-id`        | the delivery, the same on every retry, so a receiver can drop one it has seen     |
| `webhook-timestamp` | unix seconds when this try was sent; refuse one far from your own clock           |
| `webhook-signature` | `v1,` and the base64 HMAC-SHA256 of `id.timestamp.body`, space-separated when two |

Each address has its own secret, `whsec_` and 32 random bytes, shared by every alert that posts to
it. Settings › Alerts shows it under the address once an alert holding that address is saved, and
rolls it there: the old secret keeps signing beside the new one for 24 hours (`FS_WEBHOOK_KEEP_HOURS`,
at most a week), long enough to move the receiver over. Showing and rolling both leave an audit row
without the secret in it.

`values.address` reads "near <town>" when no street is known for the spot, and `values.addressCredit`
is then the credit the licence of the town names asks for: show the two together.

## People and agents

Three roles (owner, operator, viewer) are answered from one table of twenty-seven actions in
[`packages/contract/src/plain/access.ts`](../packages/contract/src/plain/access.ts), which the
console greys its buttons out from and the server refuses by. Video is the sensitive thing in this
product, so a viewer watches and reads and takes no copy, an operator works the fleet, and only an
owner hands out access or changes what the install is. People arrive by an invitation link with a
code. Mail is optional: given an SMTP relay (`FS_SMTP_URL`, `FS_MAIL_FROM`), the install mails the
invitation, a link to set a forgotten password, a link to confirm a new sign-in email, what an
alert's email action says, and
tachograph reminders to every owner and operator; without one the inviter hands the link over, a
forgotten password is an owner's job, nobody changes their email, and events stay cards on Events. Two-step
verification is a TOTP secret, turned on per account. A passkey, added on Account, signs in without
an address or a password; one that checked a fingerprint, a face or a PIN counts as both steps.

Something that is not a browser gets an API key instead, and the same action table answers for it.
`/v1/mcp` speaks MCP over such a key, with fifty-two tools: everything the console can answer
about the fleet, a unit, a card, a trip, a sensor, a report or a dashboard, and the writes that go
with them — review a card and comment on it, pull footage, share a clip, keep and drop a report or a
screen, register and change a unit, change the install's settings, read the audit log. A key
carries an explicit set of those, narrower than its role, and has no expiry — it stays live until
an owner revokes it; it cannot mint keys, touch people or delete footage whatever role it holds,
and it cannot sign in to the console.
Every write either kind of actor makes is a row in the audit log, naming the key that made it. A
client that speaks no HTTP gets the same fifty-two over stdio from `routly mcp`;
[`plugin/clients/`](../plugin/clients/README.md) holds the snippet for Claude Code, Codex, Cursor and
VS Code, and in Claude Code the repository installs as a plugin, skills and slash commands included.
[06-agent-access.md](06-agent-access.md) says why keys carry an action set rather than OAuth.

Log → API requests lists what each API key asked of `/v1/mcp`: every tool call, resource read and
refused request, with its result, duration, address, country and user agent, never its arguments.
Owners read it, and it is kept as long as the install's retention. The country is read from a file
on the server and is "Unknown country" without one; [04-deploy.md](04-deploy.md) says which file.

A live key can be limited to IP ranges and to countries: by its owner on Account → API keys, or by
whoever manages keys on Settings → Access. A request from anywhere else gets 403 before its body is
read and leaves a row in that log. An address or a country that cannot be told is refused too. A key
used by `routly mcp` over stdio has no address, so its restrictions do not apply there.

When a key is used from a country it has not been used from before, its owner gets one mail naming the
key, the country and the time. The key's first country is only remembered, an unknown country never
counts, and an install with no mail relay sends nothing.
