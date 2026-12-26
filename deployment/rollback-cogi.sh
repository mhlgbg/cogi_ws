#!/usr/bin/env bash
set -Eeuo pipefail

CONFIG_FILE="${1:-/etc/cogi/deployment/deployment.env}"
RELEASE_REF="${2:-current}"
ALLOW_OPEN_DATABASE_RESTORE="${3:-no}"

log() { printf '[rollback-cogi] %s\n' "$*"; }
fail() { printf '[rollback-cogi] ERROR: %s\n' "$*" >&2; exit 1; }

[[ -r "$CONFIG_FILE" ]] || fail "Missing deployment config: $CONFIG_FILE"
# shellcheck disable=SC1090
source "$CONFIG_FILE"

: "${DEPLOYMENT_ROOT:=/opt/cogi/deployment}"
: "${BACKEND_COMPOSE:?BACKEND_COMPOSE is required}"
: "${FRONTEND_COMPOSE:?FRONTEND_COMPOSE is required}"
: "${BACKEND_ENV_FILE:?BACKEND_ENV_FILE is required}"
: "${NGINX_ENV_FILE:?NGINX_ENV_FILE is required}"
: "${POSTGRES_CONTAINER:?POSTGRES_CONTAINER is required}"
: "${BACKEND_CONTAINER:?BACKEND_CONTAINER is required}"
: "${FRONTEND_CONTAINER:?FRONTEND_CONTAINER is required}"
: "${NGINX_CONTAINER:?NGINX_CONTAINER is required}"
: "${DATABASE_NAME:?DATABASE_NAME is required}"
: "${DATABASE_SCHEMA:?DATABASE_SCHEMA is required}"
: "${DATABASE_USER:?DATABASE_USER is required}"
: "${DATABASE_ADMIN_USER:?DATABASE_ADMIN_USER is required}"
: "${DATABASE_OWNER:?DATABASE_OWNER is required}"
: "${EXPECTED_DATABASE_INSTANCE_ID:?EXPECTED_DATABASE_INSTANCE_ID is required}"
: "${KEEP_MAINTENANCE:=false}"

BACKUPS="$DEPLOYMENT_ROOT/backups"
LOGS="$DEPLOYMENT_ROOT/logs"
LOCK_FILE="$DEPLOYMENT_ROOT/cogi-release.lock"
mkdir -p "$BACKUPS" "$LOGS"
exec 9>"$LOCK_FILE"
flock -n 9 || fail "Another deploy/rollback is running"

STATE_FILE="$DEPLOYMENT_ROOT/deployment-state.json"
if [[ "$RELEASE_REF" == "current" ]]; then
  if [[ -r "$STATE_FILE" ]]; then
    release_id="$(python3 - "$STATE_FILE" <<'PY'
import json,sys
state=json.load(open(sys.argv[1],encoding='utf-8'))
print(state.get('deployReleaseId') if state.get('status') in ('DEPLOYING','FAILED') else state.get('deployReleaseId','current'))
PY
)"
    backup_completed="$(python3 - "$STATE_FILE" <<'PY'
import json,sys
print('true' if json.load(open(sys.argv[1],encoding='utf-8')).get('backupCompleted') else 'false')
PY
)"
    [[ "$backup_completed" == "true" ]] || fail "Default rollback requires a completed deployment backup"
  else
    [[ -r "$DEPLOYMENT_ROOT/current-release-id" ]] || fail "current-release-id not found"
    release_id="$(cat "$DEPLOYMENT_ROOT/current-release-id")"
  fi
else
  release_id="$RELEASE_REF"
fi
backup_dir="$BACKUPS/$release_id"
[[ -d "$backup_dir" ]] || fail "Backup not found: $backup_dir"

cd "$backup_dir"
sha256sum -c SHA256SUMS.txt >/dev/null || fail "Backup checksum mismatch"
for required in BACKUP_COMPLETE frontend-image.tar docker-compose.backend.yml docker-compose.phase2.yml backend.env nginx.env nginx.gateway.conf manifest.json; do
  [[ -r "$required" ]] || fail "Backup artifact missing: $required"
done
backup_database="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['databaseName'])
PY
)"
backup_schema="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['databaseSchema'])
PY
)"
backup_owner="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['databaseOwner'])
PY
)"
backup_instance="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['databaseInstanceIdentifier'])
PY
)"
previous_release_id="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1])).get('previousReleaseId','UNKNOWN'))
PY
)"
database_backed_up="$(python3 - manifest.json <<'PY'
import json,sys
print('true' if json.load(open(sys.argv[1])).get('databaseBackedUp', True) else 'false')
PY
)"
if [[ "$database_backed_up" == "true" ]]; then
  for required in database.dump database-metadata.json backend-image.tar; do
    [[ -r "$required" ]] || fail "Backup artifact missing: $required"
  done
fi
[[ "$backup_database" == "$DATABASE_NAME" ]] || fail "Backup database identity does not match configured database"
[[ "$backup_schema" == "$DATABASE_SCHEMA" ]] || fail "Backup schema identity does not match configured schema"
[[ "$backup_owner" == "$DATABASE_OWNER" ]] || fail "Backup database owner does not match configured owner"
[[ "$backup_instance" == "$EXPECTED_DATABASE_INSTANCE_ID" ]] || fail "Backup PostgreSQL instance does not match configured instance"
[[ "$(cat BACKUP_COMPLETE)" == "complete" ]] || fail "Backup was not marked complete"

for container in "$POSTGRES_CONTAINER" "$BACKEND_CONTAINER" "$FRONTEND_CONTAINER" "$NGINX_CONTAINER"; do
  docker inspect "$container" >/dev/null 2>&1 || fail "Required container missing: $container"
done
database_identity="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select current_database() || ':' || current_schema()" | tr -d '[:space:]')"
[[ "$database_identity" == "$DATABASE_NAME:$DATABASE_SCHEMA" ]] || fail "Database identity mismatch: $database_identity"
database_instance="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select system_identifier::text from pg_control_system()" | tr -d '[:space:]')"
[[ "$database_instance" == "$EXPECTED_DATABASE_INSTANCE_ID" ]] || fail "PostgreSQL instance identity mismatch"

gateway_running="$(docker inspect -f '{{.State.Running}}' "$NGINX_CONTAINER" 2>/dev/null || echo false)"
opened_at=""
if [[ -r "$STATE_FILE" ]]; then
  opened_at="$(python3 - "$STATE_FILE" <<'PY'
import json,sys
print(json.load(open(sys.argv[1],encoding='utf-8')).get('openedAtUtc') or '')
PY
)"
fi
if [[ "$database_backed_up" == "true" && -n "$opened_at" && "$ALLOW_OPEN_DATABASE_RESTORE" != "yes" ]]; then
  fail "Gateway is open. Restoring the old dump can lose data written after backup. Re-run with third argument 'yes' only after explicit approval."
fi

expected_backend_id="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['backendImageId'])
PY
)"
expected_frontend_id="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['frontendImageId'])
PY
)"
if [[ "$database_backed_up" == "true" ]]; then docker load -i backend-image.tar; fi
docker load -i frontend-image.tar
if [[ "$database_backed_up" == "true" ]]; then
  docker image inspect "$expected_backend_id" >/dev/null 2>&1 || fail "Rollback backend image archive is not loadable"
fi
docker image inspect "$expected_frontend_id" >/dev/null 2>&1 || fail "Rollback frontend image archive is not loadable"

log_file="$LOGS/rollback-$release_id.log"
exec > >(tee -a "$log_file") 2>&1
log "Rolling back release $release_id"

docker stop "$NGINX_CONTAINER"
docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" stop cogi-frontend
if [[ "$database_backed_up" == "true" ]]; then
  docker compose --env-file "$BACKEND_ENV_FILE" -f "$BACKEND_COMPOSE" stop cogi-backend
fi
for writer in ${EXTRA_WRITER_CONTAINERS:-}; do
  docker inspect "$writer" >/dev/null 2>&1 || fail "Configured writer container missing: $writer"
  docker stop "$writer"
done

if [[ "$database_backed_up" == "true" ]]; then
log "Creating rescue backup of the current database before rollback"
safety_dir="$BACKUPS/rollback-safety"
mkdir -p "$safety_dir"
chmod 700 "$safety_dir"
safety_dump="$safety_dir/$release_id-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker exec -u postgres "$POSTGRES_CONTAINER" pg_dump -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -Fc -C -f "/tmp/cogi-rollback-safety-$release_id.dump"
docker cp "$POSTGRES_CONTAINER:/tmp/cogi-rollback-safety-$release_id.dump" "$safety_dump"
docker exec -u postgres "$POSTGRES_CONTAINER" pg_restore --list "/tmp/cogi-rollback-safety-$release_id.dump" >/dev/null \
  || fail "Current database rescue backup is not readable"
rescue_local_hash="$(sha256sum "$safety_dump" | awk '{print $1}')"
rescue_container_hash="$(docker exec -u postgres "$POSTGRES_CONTAINER" sha256sum "/tmp/cogi-rollback-safety-$release_id.dump" | awk '{print $1}')"
[[ "$rescue_container_hash" == "$rescue_local_hash" ]] || fail "Rescue database dump checksum changed during container copy"
sha256sum "$safety_dump" > "$safety_dump.sha256"
chmod 600 "$safety_dump"

log "Restoring complete database state for $DATABASE_NAME"
docker exec -u root "$POSTGRES_CONTAINER" rm -f "/tmp/cogi-rollback-target-$release_id.dump"
docker cp database.dump "$POSTGRES_CONTAINER:/tmp/cogi-rollback-target-$release_id.dump"
docker exec -u root "$POSTGRES_CONTAINER" chown postgres:postgres "/tmp/cogi-rollback-target-$release_id.dump"
docker exec -u root "$POSTGRES_CONTAINER" chmod 600 "/tmp/cogi-rollback-target-$release_id.dump"
target_expected_hash="$(awk '$2=="database.dump"{print $1}' SHA256SUMS.txt)"
target_container_hash="$(docker exec -u postgres "$POSTGRES_CONTAINER" sha256sum "/tmp/cogi-rollback-target-$release_id.dump" | awk '{print $1}')"
[[ -n "$target_expected_hash" && "$target_container_hash" == "$target_expected_hash" ]] || fail "Target database dump checksum changed during container copy"
docker exec -u postgres "$POSTGRES_CONTAINER" pg_restore --list "/tmp/cogi-rollback-target-$release_id.dump" >/dev/null \
  || fail "Database archive is not readable by postgres"
restore_rescue() {
  docker exec -u postgres "$POSTGRES_CONTAINER" pg_restore --version >/dev/null || return 1
  docker exec -u postgres "$POSTGRES_CONTAINER" dropdb -U "$DATABASE_ADMIN_USER" --if-exists --force "$DATABASE_NAME" || return 1
  docker exec -u postgres "$POSTGRES_CONTAINER" pg_restore -U "$DATABASE_ADMIN_USER" -d postgres --create --exit-on-error "/tmp/cogi-rollback-safety-$release_id.dump" || return 1
  docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select current_database() || ':' || current_schema()" >/dev/null || return 1
}
set +e
docker exec -u postgres "$POSTGRES_CONTAINER" dropdb -U "$DATABASE_ADMIN_USER" --if-exists --force "$DATABASE_NAME"
drop_status=$?
restore_status=0
if [[ "$drop_status" -eq 0 ]]; then
  docker exec -u postgres "$POSTGRES_CONTAINER" pg_restore -U "$DATABASE_ADMIN_USER" -d postgres --create --exit-on-error -v "/tmp/cogi-rollback-target-$release_id.dump"
  restore_status=$?
else
  restore_status=1
fi
set -e
if [[ "$drop_status" -ne 0 || "$restore_status" -ne 0 ]]; then
  log "Target restore failed; automatically restoring rescue dump"
  docker exec -u postgres "$POSTGRES_CONTAINER" dropdb -U "$DATABASE_ADMIN_USER" --if-exists --force "$DATABASE_NAME" || true
  restore_rescue || fail "Target and rescue restore both failed; manual recovery required from $safety_dump"
  fail "Target restore failed; current pre-rollback database was recovered"
fi
docker exec -u postgres "$POSTGRES_CONTAINER" rm -f "/tmp/cogi-rollback-target-$release_id.dump" "/tmp/cogi-rollback-safety-$release_id.dump"
fi

log "Restoring previous Docker images"
old_backend_image="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['backendImageId'])
PY
)"
old_frontend_image="$(python3 - manifest.json <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['frontendImageId'])
PY
)"
[[ -n "$old_frontend_image" ]] || fail "Previous frontend image identifier is missing"
if [[ "$database_backed_up" == "true" ]]; then
  [[ -n "$old_backend_image" ]] || fail "Previous backend image identifier is missing"
  [[ "$(docker image inspect "$old_backend_image" --format '{{.Id}}')" == "$expected_backend_id" ]] || fail "Loaded rollback backend image ID mismatch"
fi
[[ "$(docker image inspect "$old_frontend_image" --format '{{.Id}}')" == "$expected_frontend_id" ]] || fail "Loaded rollback frontend image ID mismatch"

install -m 600 nginx.env "$NGINX_ENV_FILE"
cp docker-compose.phase2.yml "$FRONTEND_COMPOSE"
if [[ "$database_backed_up" == "true" ]]; then
  install -m 600 backend.env "$BACKEND_ENV_FILE"
  cp docker-compose.backend.yml "$BACKEND_COMPOSE"
fi
cp nginx.gateway.conf "$(dirname "$FRONTEND_COMPOSE")/nginx.gateway.conf"

cat > "$backup_dir/backend.rollback.override.yml" <<EOF
services:
  cogi-backend:
    image: $old_backend_image
EOF
cat > "$backup_dir/frontend.rollback.override.yml" <<EOF
services:
  cogi-frontend:
    image: $old_frontend_image
EOF

if [[ "$database_backed_up" == "true" ]]; then
docker compose --env-file "$BACKEND_ENV_FILE" -f "$BACKEND_COMPOSE" -f "$backup_dir/backend.rollback.override.yml" up -d --no-build cogi-backend
for _ in $(seq 1 60); do
  [[ "$(docker inspect -f '{{.State.Health.Status}}' "$BACKEND_CONTAINER" 2>/dev/null || true)" == "healthy" ]] && break
  sleep 5
done
[[ "$(docker inspect -f '{{.State.Health.Status}}' "$BACKEND_CONTAINER")" == "healthy" ]] || fail "Rolled-back backend failed healthcheck"
[[ "$(docker inspect -f '{{.Image}}' "$BACKEND_CONTAINER")" == "$expected_backend_id" ]] || fail "Rolled-back backend container image ID mismatch"
fi

docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" -f "$backup_dir/frontend.rollback.override.yml" up -d --no-build cogi-frontend
for _ in $(seq 1 30); do
  [[ "$(docker inspect -f '{{.State.Health.Status}}' "$FRONTEND_CONTAINER" 2>/dev/null || true)" == "healthy" ]] && break
  sleep 3
done
[[ "$(docker inspect -f '{{.State.Health.Status}}' "$FRONTEND_CONTAINER")" == "healthy" ]] || fail "Rolled-back frontend failed healthcheck"
[[ "$(docker inspect -f '{{.Image}}' "$FRONTEND_CONTAINER")" == "$expected_frontend_id" ]] || fail "Rolled-back frontend container image ID mismatch"

database_identity="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select current_database() || ':' || current_schema()" | tr -d '[:space:]')"
[[ "$database_identity" == "$DATABASE_NAME:$DATABASE_SCHEMA" ]] || fail "Rolled-back database identity mismatch"
restored_owner="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d postgres -v ON_ERROR_STOP=1 -tAc "select pg_catalog.pg_get_userbyid(datdba) from pg_database where datname='$DATABASE_NAME'" | tr -d '[:space:]')"
[[ "$restored_owner" == "$DATABASE_OWNER" ]] || fail "Rolled-back database owner mismatch"
if [[ "$database_backed_up" == "true" ]]; then
actual_metadata="$(mktemp)"
docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -Atc "
  select json_build_object(
    'database_name', d.datname,
    'owner', pg_get_userbyid(d.datdba),
    'encoding', pg_encoding_to_char(d.encoding),
    'collation', d.datcollate,
    'ctype', d.datctype,
    'acl', d.datacl,
    'database_role_settings', (
      select coalesce(json_agg(json_build_object('role', pg_get_userbyid(s.setrole), 'settings', s.setconfig) order by s.setdatabase, s.setrole), '[]'::json)
      from pg_db_role_setting s
      where s.setdatabase = 0 or s.setdatabase = d.oid
    ),
    'extensions', (
      select coalesce(json_agg(json_build_object('name', e.extname, 'version', e.extversion) order by e.extname), '[]'::json)
      from pg_extension e
      where e.extname <> 'plpgsql'
    )
  )
  from pg_database d
  where d.datname = '$DATABASE_NAME'
" > "$actual_metadata"
python3 - database-metadata.json "$actual_metadata" <<'PY' || fail "Restored database metadata/extensions/settings do not match backup"
import json,sys
expected=json.load(open(sys.argv[1],encoding='utf-8'))
actual=json.load(open(sys.argv[2],encoding='utf-8'))
if expected != actual:
  raise SystemExit(1)
PY
rm -f "$actual_metadata"
fi

docker exec "$BACKEND_CONTAINER" node -e "const http=require('http');http.get('http://127.0.0.1:1337/admin',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))" \
  || fail "Rolled-back backend API verification failed"
docker exec "$FRONTEND_CONTAINER" wget -qO- http://127.0.0.1/ >/dev/null \
  || fail "Rolled-back frontend verification failed"

if [[ "$KEEP_MAINTENANCE" != "true" ]]; then
  docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" -f "$backup_dir/frontend.rollback.override.yml" up -d --no-build cogi-nginx-gateway
  for writer in ${EXTRA_WRITER_CONTAINERS:-}; do docker start "$writer"; done
fi

printf '%s\n' "$previous_release_id" > "$DEPLOYMENT_ROOT/current-release-id"
python3 - "$STATE_FILE" "$release_id" "$previous_release_id" "$KEEP_MAINTENANCE" <<'PY'
import json,sys,datetime,os,tempfile
state={
  'deployReleaseId': sys.argv[2],
  'rolledBackToReleaseId': sys.argv[3],
  'status': 'ROLLED_BACK_MAINTENANCE' if sys.argv[4].lower()=='true' else 'ROLLED_BACK_OPEN',
  'rollbackCompletedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
  'openedAtUtc': None if sys.argv[4].lower()=='true' else datetime.datetime.now(datetime.timezone.utc).isoformat(),
}
fd,tmp=tempfile.mkstemp(prefix='.deployment-state-',dir=os.path.dirname(sys.argv[1]))
with os.fdopen(fd,'w',encoding='utf-8') as f: json.dump(state,f,indent=2)
os.replace(tmp,sys.argv[1])
PY
log "Rollback completed for release $release_id -> $previous_release_id"
