#!/usr/bin/env bash
# Hourly PostgreSQL backup for the live v2 database.
#
# The v1 stack ran scripts/backup/database-hourly.sh through supervisord, but
# that scheduler died with the v1 container on 2026-11-06 — every backup after
# that date was missing. This is the v2 equivalent and it is intentionally
# dumb: one dump per hour, validated, written to the repo's backups/ tree.
#
# The dump runs inside the career_groove_v2 container (it owns the Postgres
# cluster and the pg_dump binary) and is streamed out to the host.
set -uo pipefail

CONTAINER="${CG_V2_CONTAINER:-career_groove_v2}"
DB_NAME="${CG_V2_DB:-careergroove}"
DB_USER="${CG_V2_DB_USER:-postgres}"
BACKUP_ROOT="${CAREER_GROOVE_BACKUP_ROOT:-/mnt/storage/docker/career_groove/backups}"
RETENTION_DAYS="${CG_BACKUP_RETENTION_DAYS:-30}"

year="$(date +%Y)"
week="WK$(date +%V)"
day="$(date +%a%d)"
hour="$(date +%-H)"
timestamp="$(date +%Y%m%d_%H%M%S)"

destination_dir="$BACKUP_ROOT/database/$year/$week/$day/$hour"
destination="$destination_dir/career_groove_v2_db_${timestamp}.dump"
staging="$destination_dir/.career_groove_v2_db_${timestamp}.dump.tmp"

mkdir -p "$destination_dir"

if ! docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc --no-owner --no-acl > "$staging" 2>/dev/null; then
  echo "[database-backup] pg_dump failed; discarding partial file." >&2
  rm -f "$staging"
  exit 1
fi

# A truncated custom dump is worse than no dump: validate before publishing.
# pg_restore cannot read the custom format from stdin, so copy it into the
# container (which owns pg_restore) and inspect it there.
if ! docker cp "$staging" "$CONTAINER:/tmp/cg-verify.dump" 2>/dev/null; then
  echo "[database-backup] Could not stage dump for validation; discarding." >&2
  rm -f "$staging"
  exit 1
fi
if ! docker exec "$CONTAINER" pg_restore --list /tmp/cg-verify.dump >/dev/null 2>&1; then
  echo "[database-backup] Invalid dump; discarding: $staging" >&2
  docker exec "$CONTAINER" rm -f /tmp/cg-verify.dump >/dev/null 2>&1
  rm -f "$staging"
  exit 1
fi
docker exec "$CONTAINER" rm -f /tmp/cg-verify.dump >/dev/null 2>&1

mv "$staging" "$destination"
echo "[database-backup] wrote $destination ($(du -h "$destination" | cut -f1))"

# The seed file is the account baseline (users, skills, work chapters) and it
# is gitignored, so it lives on exactly one disk. Keep one protected copy next
# to the dumps: without it a fresh cluster has no accounts at all.
seed_source="${CG_V2_SEED_FILE:-/mnt/storage/docker/career_groove/v2/seed/seed.json}"
if [ -f "$seed_source" ]; then
  mkdir -p "$BACKUP_ROOT/seed"
  install -m 600 "$seed_source" "$BACKUP_ROOT/seed/seed.json"
  echo "[database-backup] refreshed $BACKUP_ROOT/seed/seed.json"
fi

# Retention: drop dumps older than the retention window.
find "$BACKUP_ROOT/database" -name 'career_groove_v2_db_*.dump' -type f -mtime "+${RETENTION_DAYS}" -print -delete 2>/dev/null | sed 's/^/[database-backup] pruned /'
