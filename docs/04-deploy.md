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
`FS_ATTACH_PORT`, `FS_MEDIA_TCP_PORT` and `FS_FTP_PORT` likewise change the published port and the
one a JT/T 808 camera is told to dial.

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
from the release tag you intend to run, and pass that same tag as `FS_VERSION` (`v0.4.0` here):

```sh
curl -fsSL https://raw.githubusercontent.com/assettrackhq/routly/v0.4.0/deploy/install.sh -o install.sh
sudo FS_VERSION=v0.4.0 sh install.sh
```

The installer downloads `compose.yaml`, `Caddyfile` and `postgres-init.sh` from that tag, never
from the moving `main` branch. `FS_VERSION` defaults to `v0.4.0`; it sets both image tags to the
version without its leading `v`. Set `FS_TAG` and `FS_GATEWAY_TAG` separately only when the two
images must differ. The installer writes both into `.env`, whose defaults are otherwise `0.4.0`,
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

Or, on Hetzner, paste this into the **user-data** field of the create-server form, with your own
domain and e-mail. Cloud-init has no terminal to ask on, so the installer stops unless both are
already in the environment:

```sh
#!/bin/sh
export FS_VERSION=v0.4.0
export FS_DOMAIN=fleet.example.com
export FS_ACME_EMAIL=you@example.com
curl -fsSL "https://raw.githubusercontent.com/assettrackhq/routly/$FS_VERSION/deploy/install.sh" \
  -o /root/routly-install.sh && sh /root/routly-install.sh
```

The machine comes up already serving. Point the domain at the machine's address before the
certificate can be issued: Caddy retries until the domain resolves to it. The owner password is
printed once, into `/var/log/cloud-init-output.log` on the machine; change it after the first
sign-in.

## Upgrade

Run the installer for the next release in the same way: set `FS_VERSION` to its tag. It keeps the
`.env` and the data volume, updates both image tags, pulls the new images, starts Postgres first,
and runs `postgres-init.sh` (mounted in the postgres container as
`/usr/local/bin/routly-app-role`) to create or update the `routly_app` login from
`FS_DB_APP_PASSWORD` before the rest of the stack starts. If an older `.env` has no
`FS_DB_APP_PASSWORD`, the installer adds a generated value to it and the role is updated from
that. Compose passes the literal password to the server separately from its database URL, which
the server percent-encodes; reserved URL characters need no encoding in `.env`. The helper is
idempotent and safe on an existing cluster; nothing deletes the volume or `.env`. To run it by
hand from the install directory:

```sh
docker compose up -d --wait postgres
docker compose exec -T postgres sh /usr/local/bin/routly-app-role
```

On an upgrade, before pulling the new images or starting the server, the installer attempts
`pg_dump -U routly -Fc routly`. If the Postgres container is stopped, it starts Postgres first so
the dump is still taken before the server starts and migrates the database. A successful dump is
named `/opt/routly/routly-pre-upgrade-<UTC timestamp>.dump`. The attempt is best effort: if
Postgres cannot start or the dump fails, the installer prints a warning and the upgrade continues,
so check for the **Pre-upgrade dump complete** line before relying on it. Copy the dump off the
host together with `.env` and the media backup.

Release publication requires a successful CI run for the exact tagged commit. The release workflow
also writes keyless build provenance to GHCR and uploads an SPDX SBOM for each image. Verify the
provenance before installing a release (with the GitHub CLI installed and authenticated):

```sh
gh attestation verify oci://ghcr.io/assettrackhq/routly:0.4.0 --owner assettrackhq
gh attestation verify oci://ghcr.io/assettrackhq/routly-gateway:0.4.0 --owner assettrackhq
```

The release run's `sbom-server` and `sbom-gateway` artifacts contain the corresponding SBOMs.

## Roll back

The server runs forward-only migrations when it starts. Do not run an older image against a schema
a newer image has migrated: roll back the image **and** restore the pre-upgrade dump. Restoring
replaces every database change made since that dump; media files and S3 objects are not rolled
back.

From `/opt/routly`, set `FS_TAG` and `FS_GATEWAY_TAG` in `.env` to the previous version, set `DUMP`
to the pre-upgrade dump's actual name, then run the block as a whole. It restores the dump into a
database of its own and swaps the two names only once that has succeeded, so the disk needs room for
both. The parentheses and `set -e` stop it at the first command that fails. It refuses to start while
the copy an earlier rollback kept is still there:

```sh
DUMP=routly-pre-upgrade-20261224T120000Z.dump
(
  set -e
  docker compose up -d --wait postgres
  KEPT=$(docker compose exec -T postgres psql -U routly -d postgres -Atc \
    "SELECT count(*) FROM pg_database WHERE datname = 'routly_before_rollback'")
  [ "$KEPT" = 0 ] || {
    echo 'routly_before_rollback exists, this run changed nothing' >&2
    echo 'Before removing it, read "When a step of the rollback fails"' >&2
    exit 1
  }
  docker compose pull server gateway
  docker compose stop caddy server gateway
  docker compose exec -T postgres dropdb -U routly --if-exists routly_rollback
  docker compose exec -T postgres createdb -U routly -T template0 -O routly_app routly_rollback
  docker compose exec -T postgres pg_restore -U routly -d routly_rollback \
    --exit-on-error < "$DUMP"
  docker compose exec -T postgres psql -U routly -d postgres -v ON_ERROR_STOP=1 --single-transaction \
    -c 'ALTER DATABASE routly RENAME TO routly_before_rollback' \
    -c 'ALTER DATABASE routly_rollback RENAME TO routly' \
    -c "COMMENT ON DATABASE routly_before_rollback IS 'swapped $(date -u +%Y-%m-%dT%H:%M:%SZ)'"
  docker compose exec -T postgres sh /usr/local/bin/routly-app-role
  docker compose up -d
)
```

After the swap the newer database is kept as `routly_before_rollback`, for anything written since the
upgrade that has to be recovered by hand. Remove it when it is no longer needed, and before another
rollback:

```sh
docker compose exec -T postgres dropdb -U routly routly_before_rollback
```

### When a step of the rollback fails

List the databases to see whether the swap has happened. The copy it keeps is listed with the time of
its swap, in UTC; `date -u` shows the time now:

```sh
docker compose up -d --wait postgres
docker compose exec -T postgres psql -U routly -d postgres -Atc \
  "SELECT datname, shobj_description(oid, 'pg_database') FROM pg_database"
```

**Without `routly_before_rollback` in the list** the swap has not happened and `routly` is still the
newer database. Fix the cause and run the block again, or return to the newer version: set both tags
back to it and run the commands below. They drop the unfinished copy first. If the disk is full, free
some space before that, because Postgres needs a little to drop a database.

```sh
(
  set -e
  docker compose up -d --wait postgres
  docker compose exec -T postgres dropdb -U routly --if-exists routly_rollback
  docker compose up -d
)
```

**With `routly_before_rollback` in the list, and no time beside it or one before you first ran the
block in this rollback,** the copy is from an earlier rollback. The swap has not happened and `routly`
is still the newer database. Do not swap the names back: that would put the old copy in its place and
drop everything written since. To return to the newer version, set both tags back to it and run the
commands above; the copy can stay. To roll back, remove the copy as above and run the block again.

**With `routly_before_rollback` in the list, and a time after you first ran the block in this
rollback,** the swap has happened and `routly` is the older database, also when a later
run refused to start. The copy is the only place with what was written since the upgrade, so do not
remove it. Do not start the newer version on `routly`: it would migrate the older data and look
healthy without anything written since the upgrade.

To finish the rollback, leave the tags at the previous version and run the last two steps again:

```sh
docker compose exec -T postgres sh /usr/local/bin/routly-app-role &&
  docker compose up -d
```

To return to the newer version instead, swap the names back, then set both tags back to it and run the
commands that drop the unfinished copy, above. Anything written on the older version is dropped with it:

```sh
(
  set -e
  docker compose stop caddy server gateway
  docker compose exec -T postgres psql -U routly -d postgres -v ON_ERROR_STOP=1 --single-transaction \
    -c 'ALTER DATABASE routly RENAME TO routly_rollback' \
    -c 'ALTER DATABASE routly_before_rollback RENAME TO routly'
)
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
`caddy` service from `.env`. The server's HTTP deadlines are
`FS_HTTP_HEADERS_TIMEOUT_SECONDS` (30 seconds) for the request line and headers,
`FS_HTTP_REQUEST_TIMEOUT_SECONDS` (300 seconds) for the whole request to arrive, and
`FS_HTTP_KEEP_ALIVE_TIMEOUT_SECONDS` (75 seconds) before an idle kept-alive connection closes.

The documents a client reads before it has a key name this install's public address. Behind Caddy
the request already carries the public Host and `X-Forwarded-Proto: https`, so the address comes
out as the `https://` one the browser uses; a direct install can also name it once with
`FS_PUBLIC_URL` (an origin only), which every request header then cannot change. Without either, a
Host that is not a host a client could dial is refused instead of being echoed back.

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

The licence asks for a credit wherever the names go. The console has it behind the information
button of every map, and the mobile client under the lists and pages with an address. An alert's letter that names a town ends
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

`deploy/backup.sh` writes one timestamped directory containing a custom-format Postgres dump,
a tar archive of the whole media volume and the install's `.env`. It copies that directory to an
rclone remote or a mounted filesystem and only then prunes backups older than `BACKUP_KEEP_DAYS`
(default 14 days). The gateway and server stop before the database dump so the dump, media
archive and environment describe one quiet window, then start again. A failure stops the run with
a non-zero status, and an exit trap makes a best-effort attempt to start those services again.

The destination is required and must actually be another host or storage service. An rclone
`remote:path` is the preferred form. An absolute path is accepted only on another mounted
filesystem (for example NFS); the script compares device IDs with `.env` and both data volumes
and refuses another directory on any of those filesystems. A directory elsewhere on `/`, including
`/opt/routly/backups`, is **not** an off-host backup. The bundle contains fleet data and every
secret in `.env`, so the remote must be private and access-controlled. An rclone `crypt` remote is
appropriate when the storage provider is not trusted with plaintext.

Run from a checkout, as root. Configure an off-host rclone remote with `rclone config` (run it as
the same root user that the service uses), or mount the off-host filesystem before installing the
units. Then:

```sh
install -m 0755 deploy/backup.sh /opt/routly/backup.sh
install -m 0644 deploy/routly-backup.service deploy/routly-backup.timer /etc/systemd/system/
install -m 0600 /dev/null /etc/routly-backup.conf
```

Put the following in `/etc/routly-backup.conf`, replacing the example destination. For a mounted
destination use `BACKUP_DEST=/mnt/routly-offhost` instead. `ROUTLY_DIR`, `ROUTLY_ENV` and
`ROUTLY_COMPOSE_FILE` can override the defaults `/opt/routly`, its `.env` and its `compose.yaml`;
`BACKUP_WORK_DIR` chooses local scratch space, which must have room for a complete dump and media
tar. These are separate from the install's `.env`, which the backup itself never edits.

```sh
BACKUP_DEST=routly-backup:routly
BACKUP_KEEP_DAYS=14
```

Run once by hand and require success before enabling the daily timer. The rclone transfer is
checked against the staged files, then copied from `.partial` into a timestamped bundle whose
`COMPLETE` marker is written last. A mounted copy is compared byte for byte before its rename.
Logs make a failed upload or prune visible instead of silently keeping only the local staging
files (which are removed either way). Retention removes every old timestamp-named backup
directory, whether or not it has `COMPLETE`; it never removes `.partial` directories. Discard
every timestamp-named remote partial without inspecting its contents, only while no backup is
active, with:

```sh
BACKUP_DEST=routly-backup:routly /opt/routly/backup.sh --prune-partials
```

```sh
systemctl daemon-reload
systemctl start routly-backup.service
systemctl status routly-backup.service
systemctl enable --now routly-backup.timer
systemctl list-timers routly-backup.timer
```

The service stops the server and gateway while it takes the database dump, media tar and `.env`;
the dump is transactionally consistent in itself, and this short stop coordinates its window with
the captured media and environment. The service also restarts the server and gateway if archiving
fails, but inspect the service and containers after any failure. Do not regard a new directory at
the destination as proof of a good backup: it must have `COMPLETE`, its dump must be listed and a
restore must be drilled as below.

When `FS_S3_BUCKET` is set, clips and tachograph originals are in the bucket, not the media tar.
The tar still carries the disk-only `live`, `n9m-probe`, `spool`, `clocks.json` and `usage.json`.
Use a second bucket at the same endpoint as the automatic off-host object copy, with its own
lifecycle retention; do not use the live bucket itself as its only backup. With the AWS settings
from `.env`, this command can be scheduled alongside the timer (substitute a different bucket):

```sh
aws s3 sync s3://<bucket>/ s3://<backup-bucket>/routly/ \
  --endpoint-url "$FS_S3_ENDPOINT"
```

Keep the AWS access key in root's environment or its standard root-only credentials files, not on
a command line. The restore below must include this object copy as well as the three files in the
backup bundle.

### Restore onto a fresh host

Use a fresh host with empty Docker volumes, Docker with the compose plugin, and enough storage
for both the current media volume and what it will grow into. Keep the old host stopped or change
its camera/DNS settings before starting the replacement: two gateways must not receive the same
camera traffic. Use the same Routly release or a newer one, and Postgres 17 as in the compose
file. The following assumes a checkout of that release and a root shell at its top level.

1. **Fetch one complete backup and install its environment.** Nothing serves before the saved
   environment is installed; the explicit `stop` below also covers an existing test installation.
   Choose `STAMP`, then use either the rclone command or the mounted-path copy. Restore only a
   bundle with `COMPLETE`; its absence means the upload may be incomplete even when the three
   larger files are present. On root-squashed NFS, restore through rclone from the backup server's
   local view: the private secret must not be made world-readable to get it past NFS permissions.
   Do not run `install.sh`: it is allowed to generate a new environment when none exists, and a
   new `FS_SECRET_KEY` would make stored third-party keys unreadable.

   ```sh
   STAMP=routly-20261224T020000Z
   RESTORE=/root/routly-restore
   mkdir -m 0700 "$RESTORE"
   # Or, on a mounted destination: test -f "/mnt/routly-offhost/$STAMP/COMPLETE"
   rclone copy "routly-backup:routly/$STAMP" "$RESTORE"
   test -f "$RESTORE/COMPLETE"
   # Or, on a mounted destination: cp -a "/mnt/routly-offhost/$STAMP/." "$RESTORE/"

   install -d -m 0755 /opt/routly
   install -m 0644 deploy/compose.yaml deploy/Caddyfile /opt/routly/
   install -m 0755 deploy/postgres-init.sh /opt/routly/postgres-init.sh
   install -m 0600 "$RESTORE/routly.env" /opt/routly/.env
   cd /opt/routly
   docker compose stop server gateway
   ```

2. **Start only the empty database, then recreate its cluster-wide roles before restoring.** The
   database image and `postgres-init.sh` create the `routly` superuser and `routly_app` login and
   take their passwords from the restored `.env`. `pg_dump` does not save roles, while ownership,
   grants and forced row-level security in the dump refer to `fs_app` and `fs_system`, so create
   those NOLOGIN roles explicitly. Do not use the application login to read the backup: unlike
   `routly`, it cannot dump rows behind `FORCE ROW LEVEL SECURITY`.

   ```sh
   docker compose up -d --wait postgres
   docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U routly -d routly <<'SQL'
   CREATE ROLE fs_app NOLOGIN;
   CREATE ROLE fs_system NOLOGIN;
   GRANT fs_app TO routly_app;
   GRANT fs_system TO routly_app WITH INHERIT FALSE, SET TRUE;
   SQL
   ```

3. **Restore the database before the server can run migrations.** A fresh database needs no drop
   or clean. Keep ownership and ACLs from the dump: `--no-owner` would make restored objects belong
   to the wrong role. `postgres-init.sh` afterwards reasserts the current role passwords, ownership
   and grants; `routly_app` owns the database and application objects but remains `NOSUPERUSER` and
   `NOBYPASSRLS`.

   ```sh
   docker compose exec -T postgres pg_restore -U routly -d routly --exit-on-error \
     < "$RESTORE/routly.dump"
   docker compose exec -T postgres sh /usr/local/bin/routly-app-role
   ```

4. **Restore media as the existing UID/GID 10001.** Both application containers use that user and
   the backup tar is created from that same server image, so no privileged `chown` nor bypass of
   `cap_drop: ALL` is necessary. The one-off container does not start the application or its
   dependencies.

   ```sh
   docker compose run --rm --no-deps -T --user 10001:10001 --entrypoint tar \
     server -C /media -xf - < "$RESTORE/media.tar"
   ```

   If `.env` names an S3 bucket, restore the separately copied objects into that bucket before
   serving restored records. For a copy at the same endpoint:

   ```sh
   aws s3 sync s3://<backup-bucket>/routly/ s3://<bucket>/ \
     --endpoint-url "$FS_S3_ENDPOINT"
   ```

5. **Start and inspect the whole install.** The server may run migrations from an older backup;
   wait for health and read these logs before sending traffic to the new gateway.

   ```sh
   docker compose up -d
   docker compose ps
   docker compose logs --no-color server gateway
   ```

### Restore drill

Do this on an isolated fresh host periodically, not merely after a disaster. A directory listing,
a successful timer or `pg_restore -l` alone does not prove recovery.

- [ ] Fetch a complete timestamped bundle, restore it by the steps above, and see every service
      healthy with no database migration or ownership errors in the logs.
- [ ] Check the database contains known pre-backup people and vehicles, rather than a newly seeded
      empty install:

  ```sh
  docker compose exec -T postgres psql -U routly -d routly -c \
    'SELECT (SELECT count(*) FROM "user") AS users, (SELECT count(*) FROM vehicle) AS vehicles;'
  docker compose exec -T postgres pg_restore -l < "$RESTORE/routly.dump"
  ```

- [ ] Put a uniquely named sentinel under `/media` on the source before a drill backup. After the
      restore, check that exact file with `docker compose exec -T server test -f
      /media/<sentinel>`, download one older clip through the console, and download an older
      tachograph original. Where object storage is enabled, those last two checks prove the object
      copy, not the media tar.
- [ ] Sign in as an existing user, confirm a known vehicle and its history, and check that the
      gateway accepts a test device. Verify `.env` is mode 0600 and `FS_SECRET_KEY` still opens an
      outside-service credential that was saved before the backup.
- [ ] Check `/media` ownership is 10001:10001 and record the backup stamp, operator, date and
      results. Fix failures and repeat the drill; the production backup is not trustworthy until
      this pass is complete.
