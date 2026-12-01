# Database runbook (v2)

Everything below describes the **single live database** that CareerGroove v2
uses. There is exactly one. It lives inside the `career_groove_v2` container
(which runs Postgres and the app together) and it survives container rebuilds
because its cluster is on a named Docker volume.

## Where the data lives

| Thing | Value |
|---|---|
| Container | `career_groove_v2` (network mode: host) |
| Postgres | inside the container, port `5432` |
| Connection (from the repo) | `postgresql://postgres:career_groove@localhost:5432/careergroove` |
| Data volume | `careergroove_v2_pgdata` → `/var/lib/postgresql/data` |
| App env source | `v2/Dockerfile` + `v2/scripts/entrypoint.sh` (they hardcode 5432 — the `.env` files do **not** control the container) |
| Local dev env | `v2/.env` (and the repo-root `.env`) point at the same 5432 |

Check what you are connected to at any time:

```bash
curl -s http://localhost:3000/api/health | jq
```

```json
{
  "ok": true,
  "app": "careergroove-v2",
  "database": { "host": "localhost", "port": "5432", "database": "careergroove", "users": 2 },
  "counts": { "users": 2, "applications": 2, "jobDiscoveries": 20, "skills": 135 }
}
```

If `port` is not `5432` or `users` is `0`, you are pointed at the wrong
database — stop and fix `DATABASE_URL` before doing anything else.

## Traps that were closed on 2026-11-12

1. **A second, empty Postgres on `5433`.** A leftover container
   (`careergroove-v2-db`) served the same schema with zero rows, and both
   `.env` files pointed at it. Any CLI run therefore saw "no data" while the
   real data sat untouched on 5432. The container was removed and both `.env`
   files now point at 5432.
2. **Anonymous volume.** The base image (`postgres:17-alpine`) declares
   `VOLUME /var/lib/postgresql/data`, so Docker created an *anonymous* volume.
   A container recreate would have produced a brand new empty cluster that
   only contained the seed baseline — silently dropping applications,
   documents, job discoveries and the AI settings. The volume is now named
   (`careergroove_v2_pgdata`) and declared `external: true`.
3. **The seed overwrote live edits.** `scripts/seed.ts` upserted with
   `DO UPDATE SET` on users, profiles, jobs, residences, credentials and
   skills, so every container start reverted whatever you had changed in the
   app. Those upserts are now `DO NOTHING`, and the entrypoint only seeds a
   genuinely empty cluster.
4. **v1 migrations could corrupt the live database.** The legacy
   `scripts/migrate.mjs` now refuses to run against a database that holds the
   v2 schema.

## Backups

Hourly, at :17, via the host crontab:

```
17 * * * * /mnt/storage/docker/career_groove/v2/scripts/backup/database-hourly.sh >> /mnt/storage/docker/career_groove/backups/database/backup.log 2>&1
```

- Dumps land in `backups/database/<year>/WK<week>/<DayDD>/<hour>/`
- The `seed.json` account baseline (gitignored, password hashes included) is
  copied to `backups/seed/seed.json` with mode `600`
- 30-day retention
- Each dump is validated with `pg_restore --list` before it is published

Run it by hand:

```bash
v2/scripts/backup/database-hourly.sh
```

Prove a dump actually restores (restores into a scratch database inside the
container, compares row counts, drops the scratch copy):

```bash
v2/scripts/backup/verify-restore.sh
```

Restore for real:

```bash
docker cp backups/database/2026/WK46/Thu12/21/career_groove_v2_db_20261112_215521.dump \
  career_groove_v2:/tmp/restore.dump
docker exec career_groove_v2 psql -U postgres -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='careergroove';"
docker exec career_groove_v2 pg_restore -U postgres -d careergroove --no-owner --no-acl --clean /tmp/restore.dump
docker exec career_groove_v2 rm -f /tmp/restore.dump
```

## Score calibration

The fit score that the browser extension gates on is calibrated against a live
corpus, not by intuition:

```bash
cd v2
bun scripts/calibrate/fit-distribution.ts   # the raw board pool
bun scripts/calibrate/targeted-corpus.ts    # postings in the user's target lane
bun scripts/calibrate/score-variants.ts     # compare scoring variants
```

See `docs/specs/` for the current numbers and the recommended threshold.
