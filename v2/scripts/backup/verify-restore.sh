#!/usr/bin/env bash
# Restore test: prove the newest dump actually restores.
#
# A dump that lists cleanly is not the same as a dump that restores. This
# restores the newest backup into a scratch database inside the container,
# compares row counts against the live database, then drops the scratch copy.
#
# Usage: v2/scripts/backup/verify-restore.sh
set -uo pipefail

CONTAINER="${CG_V2_CONTAINER:-career_groove_v2}"
DB_NAME="${CG_V2_DB:-careergroove}"
DB_USER="${CG_V2_DB_USER:-postgres}"
BACKUP_ROOT="${CAREER_GROOVE_BACKUP_ROOT:-/mnt/storage/docker/career_groove/backups}"
SCRATCH="${CG_V2_SCRATCH_DB:-careergroove_restorecheck}"

latest="$(find "$BACKUP_ROOT/database" -name 'career_groove_v2_db_*.dump' -type f -printf '%T@ %p\n' 2>/dev/null | sort -n | tail -1 | cut -d' ' -f2-)"
if [[ -z "$latest" ]]; then
  echo "[restore-check] no dumps found under $BACKUP_ROOT/database" >&2
  exit 1
fi
echo "[restore-check] testing: $latest"

docker cp "$latest" "$CONTAINER:/tmp/restorecheck.dump" >/dev/null

docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "DROP DATABASE IF EXISTS $SCRATCH WITH (FORCE);" >/dev/null
docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "CREATE DATABASE $SCRATCH;" >/dev/null

if ! docker exec "$CONTAINER" pg_restore -U "$DB_USER" -d "$SCRATCH" --no-owner --no-acl /tmp/restorecheck.dump >/dev/null 2>&1; then
  echo "[restore-check] RESTORE FAILED" >&2
  docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "DROP DATABASE IF EXISTS $SCRATCH WITH (FORCE);" >/dev/null
  docker exec "$CONTAINER" rm -f /tmp/restorecheck.dump >/dev/null 2>&1
  exit 1
fi

compare() {
  local table="$1"
  local live restored
  live="$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT count(*) FROM \"$table\";" 2>/dev/null | tr -d '[:space:]')"
  restored="$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$SCRATCH" -tAc "SELECT count(*) FROM \"$table\";" 2>/dev/null | tr -d '[:space:]')"
  local status="OK"
  [[ "$live" != "$restored" ]] && status="MISMATCH"
  printf '  %-22s live=%-6s restored=%-6s %s\n' "$table" "${live:-?}" "${restored:-?}" "$status"
  [[ "$live" == "$restored" ]] || return 1
}

echo "[restore-check] row counts:"
failures=0
for table in "user" applications job_discoveries skills jobs application_events documents app_settings session; do
  compare "$table" || failures=$((failures + 1))
done

docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -c "DROP DATABASE IF EXISTS $SCRATCH WITH (FORCE);" >/dev/null
docker exec "$CONTAINER" rm -f /tmp/restorecheck.dump >/dev/null 2>&1

if [[ "$failures" -gt 0 ]]; then
  echo "[restore-check] $failures table(s) did not match" >&2
  exit 1
fi
echo "[restore-check] backup restores cleanly and matches the live database"
