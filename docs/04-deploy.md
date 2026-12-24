# Deploy

## The constraint that picks the host

The console is an ordinary web app. The gateway is not: it accepts raw TCP on

| Port      | What connects               |
| --------- | --------------------------- |
| 8808      | JT/T 808 terminal link      |
| 8809      | T/JSATL12 attachment upload |
| 8810      | Streamax N9M recorder       |
| 5027      | Teltonika trackers          |
| 1078      | JT/T 1078 video             |
| 8821      | FTP control                 |
| 8830–8840 | FTP passive data            |

and passive FTP only works if the address the gateway announces is the address the camera
reaches. A camera is given that address once, at fitting, by hand.

For Streamax N9M, use the same public host and port for registration and media.
Set `FS_N9M_PORT` to change both the published port and the port advertised for live video.

So: **a plain VM with a static public IPv4**. Not negotiable, and it rules out every
platform that maps ports on your behalf.

## Hosts

|                                              | Raw TCP + static IP     | Egress                                            | Verdict                                                                                 |
| -------------------------------------------- | ----------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Hetzner (CX23, CAX11)                        | yes                     | 20 TB included on EU plans, ~€1–1.19/TB over      | **use this**                                                                            |
| DigitalOcean droplet                         | yes                     | 500 GiB included, $0.01/GiB over, pooled per team | fine, and the only provider with a real Marketplace button                              |
| AWS EC2 / Lightsail                          | yes, with an Elastic IP | $0.09/GB after 100 GB                             | no: clips are the traffic, and this is the expensive way to send them                   |
| Oracle Always Free                           | yes                     | 10 TB                                             | no — see below                                                                          |
| Workers, Pages, Render, Vercel, App Platform | no                      | —                                                 | cannot carry raw TCP at all                                                             |
| Fly, Railway                                 | partly                  | paid                                              | a port from their pool and an address that can change; for cameras that is a site visit |

Oracle's free tier disqualifies itself: the allowance was halved to 2 OCPU / 12 GB on
2026-08-18, and idle instances are reclaimed when 95th-percentile CPU stays under 20% for
seven days. A two-camera install is idle by definition.

Hetzner's figures move — prices rose on 2026-04-01 and 2026-06-15, CX22 became CX23, and
cheap plans are intermittently unorderable. Check the live order screen rather than this
table. CAX11 (ARM) is cheaper and large enough: the server and gateway images are published for
both `linux/amd64` and `linux/arm64` (`.github/workflows/release.yml`, on every `v*` tag), and
Docker pulls the one the host runs.

## Requirements

PostgreSQL 16 or newer. The migrations grant `fs_system` to the login role with `WITH INHERIT FALSE,
SET TRUE`, which older servers do not parse. The compose file runs 17.

Per camera, with margin:

| What      | How much                                               |
| --------- | ------------------------------------------------------ |
| clips     | ~2 MB per 10 s event, 20 events/day → ~1.2 GB/month    |
| positions | 7 200 rows/day → ~26 MB/year                           |
| disk      | ~3.5 GB per camera at the default 90-day retention     |
| memory    | gateway ~30 MB, app ~120 MB → 2 GB is plenty           |
| egress    | measured in gigabytes, so pick a host that includes it |

A Teltonika tracker sends positions and IO only, no clips, so it costs the positions row and little
else. Tachograph files are small next to video (a card download is kilobytes, a vehicle unit's a
few megabytes at most), sit on the same disk as the clips and are never deleted automatically,
because the law wants them kept. The TachoSync import needs outbound HTTPS to `api.tacho.teltonika.lt`
(`FS_TACHOSYNC_URL`) and the `FS_SECRET_KEY` the installer generates, under which it seals the key.

So two vans want 40 GB and ten want 100 GB, and past that it is the disk that gives first unless
clips and tachograph files go to an S3-compatible bucket: nothing here counts vehicles. One process
serves them all, because the cameras push and nobody polls. Everything but the gateway, the
database and Caddy runs in that one Node process: no Redis, no queue.

## Weather on events

An event can keep the temperature and the precipitation of its place and hour, and whether ice was
likely. It is off until `.env` has `FS_WEATHER_CONTACT`: an email address or an `https://` page where
the source, MET Norway, can reach you. Setting it accepts
[their terms](https://api.met.no/doc/TermsOfService) for this install, so somebody who may do that
should read them first. The box then needs outbound HTTPS to `api.met.no`, which gets the contact and
the position of an event to two decimals (about a kilometre), and nothing about the unit or the
company. A value that is not a real contact stops the server at start.

Only an event at most an hour old is looked up (`FS_WEATHER_CUTOFF_MINUTES`, which can only be
lowered). That includes events already stored when you set the contact: once it is set, the positions
of events from the hour before are sent too, and those events get their weather. Anything older, or
arriving more than an hour late, keeps no weather and its position is not sent.

## Passkeys

People can sign in with a passkey when `FS_CONSOLE_URL` is an `https` address with a domain name; the
compose file sets it from `FS_DOMAIN`. At an IP address or over plain `http` the console offers none
(`http://localhost` is the exception, for development).

A passkey belongs to one host name. If the install moves to another, the passkeys people have stop
working: they sign in with their passwords and add new ones. The old ones stay in Account until they
are removed. A password reset, by mail or with `routly password`, removes every passkey of that person.

## Object storage

Clips and tachograph files can live in an S3-compatible bucket instead of on the box's disk. The
gateway and the server take the same five settings from `.env`: `FS_S3_BUCKET`, `FS_S3_ENDPOINT`,
`FS_S3_REGION` (default `eu-central-1`), `FS_S3_KEY` and `FS_S3_SECRET`. An endpoint without a
scheme gets `https://`. Leaving the bucket empty keeps everything on the shared disk. A bucket
without endpoint, key or secret stops the server at start and names the variable that is missing.
The disk keeps `live` (HLS playlists and segments under `FS_LIVE_DIR`), `n9m-probe`, `spool`,
`clocks.json` and `usage.json` either way.

The bucket can stay private: cameras send to the gateway, which writes to the bucket directly, and
the console, downloads, share links and agent tools read every file through the server. The key
needs permission to list the bucket, get, put and delete objects, and abort multipart uploads.
Without list, a missing object answers 403 and the server reports a storage failure instead of a
missing file.

Every `aws` command below needs the same key, secret and region as the install, passed as
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_DEFAULT_REGION`, and the install's endpoint
as `--endpoint-url "$FS_S3_ENDPOINT"` (the endpoint from `.env`, with its scheme).

To switch an existing install from its disk to a bucket, copy once while everything is still
running, stop the gateway and server, empty `./media`, copy again and sync with `--delete`, set the
settings, start the services, check that an old clip and a new clip play, and only then clear the
old files from the disk. `--delete` removes everything in the bucket that is not in the folder, so
the bucket must hold nothing else. Stopping the gateway disconnects the cameras; they reconnect
when it starts again.

```sh
export AWS_ACCESS_KEY_ID="$FS_S3_KEY"
export AWS_SECRET_ACCESS_KEY="$FS_S3_SECRET"
export AWS_DEFAULT_REGION="$FS_S3_REGION"

docker compose cp server:/media/. ./media
aws s3 sync ./media s3://<bucket>/ \
  --exclude 'live/*' --exclude 'n9m-probe/*' --exclude 'spool/*' \
  --exclude 'clocks.json' --exclude 'usage.json' \
  --endpoint-url "$FS_S3_ENDPOINT"

docker compose stop gateway server
rm -rf ./media && mkdir ./media
docker compose cp server:/media/. ./media
aws s3 sync ./media s3://<bucket>/ --delete \
  --exclude 'live/*' --exclude 'n9m-probe/*' --exclude 'spool/*' \
  --exclude 'clocks.json' --exclude 'usage.json' \
  --endpoint-url "$FS_S3_ENDPOINT"

# set FS_S3_BUCKET, FS_S3_ENDPOINT, FS_S3_REGION, FS_S3_KEY and FS_S3_SECRET in .env, then:
docker compose up -d gateway server
```

Once an old clip and a clip recorded after the restart both play, remove the old clip and tachograph
files from the media volume and `./media`, keeping `live`, `n9m-probe`, `spool`, `clocks.json` and
`usage.json`:

```sh
docker compose exec server find /media -mindepth 1 -maxdepth 1 \
  ! -name live ! -name n9m-probe ! -name spool ! -name clocks.json ! -name usage.json \
  -exec rm -rf {} +
find ./media -mindepth 1 -maxdepth 1 \
  ! -name live ! -name n9m-probe ! -name spool ! -name clocks.json ! -name usage.json \
  -exec rm -rf {} +
```

## Install

The host behind `https://get.routly.app` is **not live yet**. Until it is, download the installer
from the release tag you intend to run, and pass that same tag as `FS_VERSION` (`v0.3.0` here):

```sh
curl -fsSL https://raw.githubusercontent.com/assettrackhq/routly/v0.3.0/deploy/install.sh -o install.sh
sudo FS_VERSION=v0.3.0 sh install.sh
```

The installer downloads `compose.yaml`, `Caddyfile` and `postgres-init.sh` from that tag, never
from the moving `main` branch. `FS_VERSION` defaults to `v0.3.0`; it sets both image tags to the
version without its leading `v`. Set `FS_TAG` and `FS_GATEWAY_TAG` separately only when the two
images must differ. The installer writes both into `.env`, whose defaults are otherwise `0.3.0`,
and pulls those explicit tags rather than `latest`.

For a manual install, take `compose.yaml`, `Caddyfile`, `postgres-init.sh` and `.env.example`
from the same release tag instead, copy the example to `.env`, fill its required values and run
`docker compose up -d` beside those files. A source checkout can use `deploy/compose.yaml`.

It asks for the domain and an e-mail for the certificate (or reads `FS_DOMAIN` and `FS_ACME_EMAIL`),
installs Docker, writes `/opt/routly/.env` with generated secrets, starts four containers,
and prints the `host:port` to type into the camera and the owner password, once.

To put the fleet in a conversation, issue a key on the box and paste it into a client:

```sh
docker compose exec server pnpm routly key issue "Claude" --owner owner@example.com
```

The token is printed once, on stdout alone, so it can be piped.
[`plugin/clients/`](../plugin/clients/README.md) has the snippet for each client.

Or, on Hetzner, paste `deploy/install.sh` into the **user-data** field of the create-server
form: the machine comes up already serving.

## Upgrade

Run the installer for the next release in the same way: set `FS_VERSION` to its tag. It keeps the
`.env` and the data volume, updates both image tags, pulls the new images, starts Postgres first,
and runs `postgres-init.sh` (mounted in the postgres container as
`/usr/local/bin/routly-app-role`) to create or update the `routly_app` login from
`FS_DB_APP_PASSWORD` before the rest of the stack starts. If an older `.env` has no
`FS_DB_APP_PASSWORD`, the installer adds a generated value to it and the role is updated from
that. The helper is idempotent and safe on an existing cluster; nothing deletes the volume or
`.env`. To run it by hand from the install directory:

```sh
docker compose up -d --wait postgres
docker compose exec -T postgres sh /usr/local/bin/routly-app-role
```

Before pulling or restarting anything on an upgrade, the installer checks for a running Postgres
container and attempts `pg_dump -U routly -Fc routly`. A successful dump is named
`/opt/routly/routly-pre-upgrade-<UTC timestamp>.dump`. The attempt is best effort: a failure
prints a warning and the upgrade continues, so check for the **Pre-upgrade dump complete** line
before relying on it. Copy the dump off the host together with `.env` and the media backup.

Release publication requires a successful CI run for the exact tagged commit. The release workflow
also writes keyless build provenance to GHCR and uploads an SPDX SBOM for each image. Verify the
provenance before installing a release (with the GitHub CLI installed and authenticated):

```sh
gh attestation verify oci://ghcr.io/assettrackhq/routly:0.3.0 --owner assettrackhq
gh attestation verify oci://ghcr.io/assettrackhq/routly-gateway:0.3.0 --owner assettrackhq
```

The release run's `sbom-server` and `sbom-gateway` artifacts contain the corresponding SBOMs.

## Roll back

The server runs forward-only migrations when it starts. Do not run an older image against a schema
a newer image has migrated: roll back the image **and** restore the pre-upgrade dump. Restoring
replaces every database change made since that dump; media files and S3 objects are not rolled
back. Take another dump first if anything written since the upgrade must be recovered manually.

From `/opt/routly`, set `FS_TAG` and `FS_GATEWAY_TAG` in `.env` to the previous version, set `DUMP`
to the pre-upgrade dump's actual name, then run:

```sh
DUMP=routly-pre-upgrade-20261224T120000Z.dump
docker compose exec -T postgres pg_dump -U routly -Fc routly > routly-before-rollback.dump
docker compose stop caddy server gateway
docker compose pull server gateway
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U routly -d routly \
  --clean --if-exists --exit-on-error < "$DUMP"
docker compose exec -T postgres sh /usr/local/bin/routly-app-role
docker compose up -d
```

## Uninstall

To stop the install but keep its database, media, certificates and configuration:

```sh
cd /opt/routly
docker compose down
```

For full cleanup, first copy the backup somewhere else. The following **irreversibly deletes the
database and media volumes**, Caddy's certificates, the generated secrets and the deploy files:

```sh
cd /opt/routly
docker compose down --volumes --remove-orphans
cd /
rm -rf /opt/routly
```

Neither command removes Docker, pulled images or objects in a separately managed S3 bucket.

## Three steps that stay manual

1. **A domain pointed at the IP.** Caddy needs one to get a certificate. An IP-only install
   works but serves HTTPS the browser will not trust.
2. **The admin password.** Generated and printed once, and never mailed: the install has no
   relay of its own, and the one person this password belongs to is standing at the machine.
3. **The address in each device.** Typed into a camera's web interface, flashed into the batch
   config before the boxes leave the shelf, or sent to a Teltonika tracker by SMS, the
   Configurator or FOTA (server, port 5027, TCP, Codec 8 Extended). This is why the IP has to be
   static.

## Tuning

Nothing in the product is a number typed into the file that uses it. Every threshold an install
might reasonably want different — when a unit counts as off the air, what speed counts as moving,
how long a footage pull may wait, how many rows a page holds, how long a shared link lives — sits
in one table, [`apps/server/src/config/limits.ts`](../apps/server/src/config/limits.ts), and each
line of it reads one `FS_` variable with a default beside it.

So tuning is editing `.env` and restarting the services that read it — `server`, `gateway` for
camera connections and FTP, and `caddy` for its own settings such as `FS_MOST_BODY_MB`:

```sh
docker compose up -d server gateway caddy
```

`deploy/.env.example` lists every server, compose and installer name, commented out unless a value
is required, with the default it falls back to. Entries whose value compose decides are marked as
such. The server is handed the whole file, so a name that is not there changes nothing. Three kinds
of number are deliberately **not** in that table: arithmetic (`DAY_MS` is a day on every install),
wire constants the protocol fixes (the TOTP step is thirty seconds because RFC 6238 says so), and
parameters the stored data was written against (the length of a scrypt key — change it and every
password already in the database stops verifying).

A carrier can put many cameras behind one address, so a large fleet on one mobile network may need
`FS_MAX_CONNS_PER_IP` raised above its default of 100. It and `FS_MAX_CONNS` (10000 by default)
cap the sockets from one address and in total on the JT/T 808, Teltonika, Howen, N9M and media
listeners, plus FTP control sockets. The attachment port (8809) is outside these caps; `0`
removes either cap.
Passive FTP uses one port per upload in progress: `FS_FTP_PASSIVE_FROM` and `FS_FTP_PASSIVE_TO`
default to 8830 and 8840. Raise the end of that range to allow one port for each upload expected
at once. Compose passes all four values to the gateway and publishes the passive range.

One value is set in `compose.yaml` instead: `FS_TRUSTED_PROXIES: 1`, because Caddy is the one proxy
in front of the server. The rate limit, the audit log and the IP restrictions of an API key take the
caller's address from the entry that many proxies from the right of `X-Forwarded-For`; the entries
left of it are whatever the client wrote. A server run without compose and reached directly leaves
it at 0, and the socket's peer is the caller; one behind a load balancer and Caddy sets 2. The
Caddy request-body ceiling is `FS_MOST_BODY_MB` (64 by default), which compose passes to the
`caddy` service from `.env`.

## The country database

Log → API requests names the country of each address. The server reads it from the `.mmdb` file
`FS_GEOIP_DB` points at when it starts, and sends no address anywhere. The server image carries
[DB-IP Lite Country](https://db-ip.com/db/download/ip-to-country-lite) (CC BY 4.0), pinned by month
and checksum in `apps/server/Dockerfile`, and the console shows the link its licence asks for.

To use another file in MaxMind's format, mount it into the server container and set `FS_GEOIP_DB` to
its path there; the link is hidden unless the file is DB-IP's, and its licence is yours to meet. A
server run without the image has no file until the variable is set. With no file, or one that cannot
be read, every country is unknown. A row keeps the country it was written with.

An API key limited to countries is refused while the country is unknown, so such a key stops working
if the file is lost, and a country list cannot be saved without one.

## Place names without a geocoder

A position with no street address reads as the town it is near: "near Kungälv, 3 km N", three
kilometres north of it. That is every position when `FS_GEOCODER_URL` is empty, and one the geocoder
has not answered for yet, cannot be reached for or knows no street at. The towns come from
`apps/server/data/towns.tsv.gz`, and no position leaves the install for them.

The file is cut from [GeoNames](https://www.geonames.org) `cities500`: about 227,000 places of more
than 500 people or the seat of a local administration, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Parts of a town and abandoned places are
left out, and only the name and the rounded coordinates are kept. `apps/server/scripts/gen-towns.ts` says how to take a
newer one.

The licence asks for a credit wherever the names go. The console has it under every screen, and the
mobile client under the lists and pages with an address. An alert's letter that names a town ends
with it, a webhook has it in `values.addressCredit`, a report's column says it in the heading (in
JSON, CSV and Markdown alike) and a footage package has it beside the address. The API and the MCP
tools answer with the bare text: whoever shows "near …" from them elsewhere adds the credit, a link
to GeoNames and to the licence.

## Health and logs

`GET /health` runs a query rather than reading a flag, and answers 503 only when the database does
not answer: that is what a restart can mend. Otherwise it answers `{ ok: true, gateway }`, the
gateway's state being `up`, `down`, or `off` when no `FS_GATEWAY_URL` is set; it never fails the
check, since restarting the server cannot bring another container back. Compose polls it every
thirty seconds, and Caddy waits for the first healthy answer before it starts.

The server writes one JSON line per API call to stdout — `req`, `method`, `path`, `status`, `ms`,
and the `user` or `key` that made it — plus one line per job run and per failure. `req` is also
the `X-Request-Id` header of the answer, so the line behind a complaint is one `grep` away:

```sh
docker compose logs server | grep '"req":"<id>"'
```

`FS_LOG_LEVEL` picks how much: `debug` adds every accepted ingest batch, `warn` keeps refusals and
failures only. Docker rotates the files at 20 MB, five deep. Set `FS_SENTRY_DSN` to a Sentry or a
self-hosted GlitchTip project and every failure is reported there too; nothing is sent while it is
empty.

On `docker compose down` or an upgrade the server stops taking requests, lets the ones in flight
finish for up to `FS_SHUTDOWN_GRACE_SECONDS`, and closes the database before it exits.

## Backup

```sh
docker compose exec -T postgres pg_dump -U routly -Fc routly > routly.dump
docker compose cp server:/media/. ./media
```

The first command dumps the database while the server keeps running; `pg_restore -l
routly.dump` lists what is in it. The second pulls the clips and tachograph files off the box onto
its disk; when `FS_S3_BUCKET` is set they live in the bucket instead, while `live`, `n9m-probe`,
`spool`, `clocks.json` and `usage.json` stay on the disk. Copy the bucket with the same CLI key,
secret, region and endpoint as the switch:

```sh
aws s3 sync s3://<bucket>/ ./media-backup --endpoint-url "$FS_S3_ENDPOINT"
```

Back up the five S3 settings alongside `.env`. That is the whole procedure.

Row-level security is forced on every table that carries an `org_id`, so `pg_dump` has to run as
a superuser or a role with `BYPASSRLS`. The database has two logins: `routly`, the superuser
the image is created with (`FS_DB_PASSWORD`), which the command above uses, and `routly_app`
(`FS_DB_APP_PASSWORD`), which the server connects as. The server's login is not a superuser, so the
policies hold it like anyone else; it owns the database and may create roles, which the migrations
need. `postgres-init.sh` creates it the first time the volume is empty, and `install.sh` runs it on
every upgrade to keep the role's password and ownership in step with `.env`, so both passwords are
set before the first `docker compose up`. Run as `routly_app` the dump fails, and with
`--enable-row-security` it succeeds with every table empty.
