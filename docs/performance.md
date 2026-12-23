# Performance baseline

A change meant to speed up ingest or a heavy read needs something to be compared with. This page
describes the repeatable load that produces those numbers and records the baseline it was taken
with. It is not a benchmark of a production install.

## Running the load

The load seeds a fleet with a retained history, replays ingest batches through the intake queue and
times the heaviest reads, then prints throughput, latency percentiles and peak memory. It is run by
hand on an empty database, never in CI, and cleans up nothing it did not create: point it at a
disposable Postgres and drop the container when done.

On Postgres, which is the baseline below:

```sh
docker run -d --name routly-load-pg \
  -p 55475:5432 \
  -e POSTGRES_PASSWORD=routly \
  -e POSTGRES_USER=routly \
  -e POSTGRES_DB=routly \
  -e FS_DB_APP_PASSWORD=routlyapp \
  -v "$PWD/deploy/postgres-init.sh:/docker-entrypoint-initdb.d/10-owner.sh:ro" \
  postgres:16.16

FS_DATABASE_URL="postgres://routly_app:routlyapp@127.0.0.1:55475/routly" \
  pnpm --filter @routly/server load -- --at 2026-12-23T16:00:00Z

docker rm -f routly-load-pg
```

Migrations run on import, so the database must be empty and owned by `routly_app`; the init script
above creates that login the way `deploy/compose.yaml` does. Without `FS_DATABASE_URL` the same
command runs on PGlite in memory, which is handy for a quick check but not comparable with the
Postgres baseline. The seed keeps its clips in a scratch directory under the temp dir and clears
`FS_S3_BUCKET`, so media stays on disk even when the shell has a bucket configured.

`apps/server/scripts/load.ts` takes flags after `--`:

| Flag        | Default                | What it sets                                                                                                 |
| ----------- | ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `--units`   | 12                     | vehicles in the seeded fleet                                                                                 |
| `--days`    | 30                     | whole days of seeded history behind the replay                                                               |
| `--seed`    | 20261206               | seed of the demo fleet and each day's driving                                                                |
| `--batches` | 120                    | ingest batches replayed after the seed                                                                       |
| `--per`     | 100                    | positions per ingest batch                                                                                   |
| `--every`   | 10                     | seconds between two positions of one unit in the replay                                                      |
| `--samples` | 12                     | timed samples per read, after one warm-up                                                                    |
| `--at`      | `2026-12-23T16:00:00Z` | ISO 8601 date or timestamp the load treats as now, so the history and replay land on the same days every run |
| `--json`    | off                    | print the result as one JSON object instead of text                                                          |

The history is seeded through `ingestBatch`, the same path a gateway batch takes, and the interval
sweeps run once over the seeded days before any read is timed. The ingest replay queues each batch
through `queueBatch` and drains it with `drainQueue`, timed round the pair, so its latency is what
one gateway batch costs from arrival to applied. `drainQueue` holds a failed batch for a later try
instead of throwing, so the load stops with a non-zero exit when a batch is not applied or the
queue is not empty at the end, and prints no throughput for incomplete work.

## What it times

The reads are the domain calls the HTTP routes make, not HTTP requests: the load opens the
database and ports directly and leaves the server and its job timers out of the process.

| Phase            | Call                                                                             | Route it answers                               |
| ---------------- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| ingest           | `queueBatch` + `drainQueue`                                                      | `POST /v1/ingest` and the intake job           |
| read unit-list   | `listUnits('UTC')`                                                               | `GET /v1/vehicles`                             |
| read zone-visits | `listZones()` then `zoneVisits` per zone                                         | `GET /v1/zones` and `GET /v1/zones/:id/visits` |
| read event-list  | `searchEvents` with the default page size                                        | `GET /v1/events`                               |
| read report      | `runReport` of a `trips` template grouped by unit and day over the whole history | `POST /v1/reports/run`                         |

The unit list includes engine hours, one sweep over every kept interval in `domain/fleet/units.ts`.
The report template is defined in `apps/server/scripts/load/reads.ts`: every trip of every unit
summed per unit and day, with totals, across the seeded history.

## Baseline

Taken on 2026-12-23 against `main` at `4cf7879`, Node 26.15.1, on the development VM:

- CPU: Intel Core i5-8600, 6 cores
- RAM: 19 GiB, shared with other workers; load average about 8 to 13 while the baseline run was
  taken
- Postgres: `postgres:16.16`, default `shared_buffers` (128 MB), default configuration
- Dataset: 12 units, 5 zones, 30 days of history (2026-11-23..2026-12-22), 48,734 positions,
  1,054 events, 1,288 intervals including 77 zone visits, 444 media files

Command (default sizes with the baseline timestamp):

```sh
FS_DATABASE_URL="postgres://routly_app:routlyapp@127.0.0.1:55475/routly" \
  pnpm --filter @routly/server load -- --at 2026-12-23T16:00:00Z
```

Result:

```text
load on postgres (12 units, 30 days)
seed: 12 units, 5 zones, 48734 positions, 1054 events, 1288 intervals (77 zone visits), 444 media in 108.2s (days 71.2s, sweeps 36.3s)
ingest: 120 batches x 100 = 12000 positions in 86.7s — 138 positions/s, 1.4 batches/s, applied 120, left 0
  batch latency: mean 722.2 ms, p50 704.2 ms, p95 853.8 ms, p99 890.1 ms, max 890.9 ms
read unit-list: 12 samples; mean 17.9 ms, p50 17.5 ms, p95 20.3 ms, p99 20.3 ms, max 20.3 ms (12 units)
read zone-visits: 12 samples over 5 zones; mean 7.3 ms, p50 6.6 ms, p95 9.6 ms, p99 9.6 ms, max 9.6 ms (77 visits)
read event-list: 12 samples; mean 4.8 ms, p50 4.7 ms, p95 5.4 ms, p99 5.4 ms, max 5.4 ms (438 events, page 50)
read report (trips 2026-11-23..2026-12-22): 12 samples; mean 22.0 ms, p50 22.2 ms, p95 24.1 ms, p99 24.1 ms, max 24.1 ms (250 rows x 8 columns)
memory: peak RSS 398.0 MiB, RSS after reads 289.0 MiB, heap used 103.3 MiB
wall: 199.1s
```

The same load on `postgres:17` (17.12), same dataset and machine, taken earlier while other workers
kept the VM heavily loaded:

```text
load on postgres (12 units, 30 days)
seed: 12 units, 5 zones, 48734 positions, 1054 events, 1288 intervals (77 zone visits), 444 media in 234.2s (days 170.4s, sweeps 62.4s)
ingest: 120 batches x 100 = 12000 positions in 149.8s — 80 positions/s, 0.8 batches/s, applied 120, left 0
  batch latency: mean 1248.3 ms, p50 1099.4 ms, p95 1578.3 ms, p99 5129.5 ms, max 9043.1 ms
read unit-list: 12 samples; mean 40.8 ms, p50 35.7 ms, p95 66.0 ms, p99 66.0 ms, max 66.0 ms (12 units)
read zone-visits: 12 samples over 5 zones; mean 21.4 ms, p50 17.2 ms, p95 53.6 ms, p99 53.6 ms, max 53.6 ms (77 visits)
read event-list: 12 samples; mean 16.2 ms, p50 12.3 ms, p95 34.6 ms, p99 34.6 ms, max 34.6 ms (438 events, page 50)
read report (trips 2026-11-23..2026-12-22): 12 samples; mean 131.2 ms, p50 106.0 ms, p95 245.3 ms, p99 245.3 ms, max 245.3 ms (250 rows x 8 columns)
memory: peak RSS 335.9 MiB, RSS after reads 221.1 MiB, heap used 75.1 MiB
wall: 388.7s
```

The dataset counts are identical because the seed is fixed. The latency gap between the two runs
cannot be attributed to the Postgres version because host load differed; compare runs taken back to
back on one host.

## Notes when comparing

- The machine is shared: wall time and ingest throughput move with what else is running. Compare
  like with like on the same host, or take several runs and compare the percentile spread.
- Peak RSS is the whole Node process (`process.resourceUsage().maxRSS`), seeding included, so it
  mostly measures the seed and ingest phases rather than the reads.
- The seed phase is not a measured target; it only produces the retained history the timed ingest
  and reads work over.
