#!/usr/bin/env bash
set -Eeuo pipefail

CONFIG_FILE="${1:-/etc/cogi/deployment/deployment.env}"
RELEASE_REF="${2:-latest}"

log() { printf '[deploy-cogi] %s\n' "$*"; }
fail() { printf '[deploy-cogi] ERROR: %s\n' "$*" >&2; exit 1; }
upsert_env_file_var() {
  local file_path="$1"
  local key="$2"
  local value="$3"
  [[ -f "$file_path" ]] || fail "Env file not found: $file_path"
  if grep -qE "^${key}=" "$file_path"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$file_path"
  else
    printf '\n%s=%s\n' "$key" "$value" >> "$file_path"
  fi
}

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
: "${BUILD_EXTRA_SPACE_GB:=20}"
: "${BUILD_NICE_LEVEL:=10}"

INCOMING="$DEPLOYMENT_ROOT/incoming"
RELEASES="$DEPLOYMENT_ROOT/releases"
BACKUPS="$DEPLOYMENT_ROOT/backups"
LOGS="$DEPLOYMENT_ROOT/logs"
LOCK_FILE="$DEPLOYMENT_ROOT/cogi-release.lock"
STATE_FILE="$DEPLOYMENT_ROOT/deployment-state.json"
STATE_ACTIVE=false
release_store_dir=""
release_store_created=false
production_stopped=false
services_stopped=false
gateway_was_running=false
old_backend_image=""
old_frontend_image=""
backup_step="not-started"
mkdir -p "$INCOMING" "$RELEASES" "$BACKUPS" "$LOGS"
exec 9>"$LOCK_FILE"
flock -n 9 || fail "Another deploy/rollback is running"

command -v docker >/dev/null || fail "docker is required"
command -v python3 >/dev/null || fail "python3 is required"
command -v sha256sum >/dev/null || fail "sha256sum is required"
[[ -r "$BACKEND_COMPOSE" && -r "$FRONTEND_COMPOSE" ]] || fail "Compose files not readable"
[[ -r "$BACKEND_ENV_FILE" && -r "$NGINX_ENV_FILE" ]] || fail "Production env files not readable"

if [[ "$RELEASE_REF" == "latest" ]]; then
  archive="$(find "$INCOMING" -maxdepth 1 -type f -name 'cogi-*.tar.gz' -printf '%T@ %p\n' | sort -nr | head -1 | cut -d' ' -f2-)"
else
  archive="$INCOMING/cogi-$RELEASE_REF.tar.gz"
fi
[[ -n "${archive:-}" && -r "$archive" ]] || fail "Release archive not found"

checksum_file="$archive.sha256"
[[ -r "$checksum_file" ]] || fail "Checksum file not found: $checksum_file"
cd "$INCOMING"
sha256sum -c "$checksum_file" >/dev/null || fail "Release archive checksum mismatch"

stage="$(mktemp -d "$DEPLOYMENT_ROOT/.deploy-XXXXXX")"
cleanup() {
  local exit_status=$?
  if (( exit_status != 0 )) && [[ "$STATE_ACTIVE" == "true" ]] && [[ -r "${STATE_FILE:-}" ]]; then
    python3 - "$STATE_FILE" <<'PY'
import json,sys,datetime,os,tempfile
state=json.load(open(sys.argv[1],encoding='utf-8'))
state['status']='FAILED'
state['failedAtUtc']=datetime.datetime.now(datetime.timezone.utc).isoformat()
fd,tmp=tempfile.mkstemp(prefix='.deployment-state-',dir=os.path.dirname(sys.argv[1]))
with os.fdopen(fd,'w',encoding='utf-8') as f: json.dump(state,f,indent=2)
os.replace(tmp,sys.argv[1])
PY
    local backup_completed
    backup_completed="$(python3 - "$STATE_FILE" <<'PY'
import json,sys
print('true' if json.load(open(sys.argv[1],encoding='utf-8')).get('backupCompleted') else 'false')
PY
)"
    if [[ "$backup_completed" != "true" && "$services_stopped" == "true" ]]; then
      log "Backup did not complete; restarting previous Production version without database restore"
      if [[ "$production_stopped" == "true" ]]; then
        if [[ -n "${old_backend_image:-}" ]]; then
          cat > "$stage/backend.recovery.override.yml" <<EOF
services:
  cogi-backend:
    image: $old_backend_image
EOF
          docker compose --env-file "$BACKEND_ENV_FILE" -f "$BACKEND_COMPOSE" -f "$stage/backend.recovery.override.yml" up -d --no-build cogi-backend || true
        else
          docker compose --env-file "$BACKEND_ENV_FILE" -f "$BACKEND_COMPOSE" up -d cogi-backend || true
        fi
      fi
      if [[ -n "${old_frontend_image:-}" ]]; then
        cat > "$stage/frontend.recovery.override.yml" <<EOF
services:
  cogi-frontend:
    image: $old_frontend_image
EOF
        docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" -f "$stage/frontend.recovery.override.yml" up -d --no-build cogi-frontend || true
      else
        docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" up -d cogi-frontend || true
      fi
      if [[ "$gateway_was_running" == "true" ]]; then
        docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" up -d cogi-nginx-gateway || true
        for writer in ${EXTRA_WRITER_CONTAINERS:-}; do docker start "$writer" || true; done
      fi
      BACKUP_FAILURE_STEP="$backup_step" python3 - "$STATE_FILE" <<'PY'
import json,sys,datetime,os,tempfile
state=json.load(open(sys.argv[1],encoding='utf-8'))
state['status']='BACKUP_FAILED_OLD_VERSION_RESTORED'
state['oldVersionRestoredAtUtc']=datetime.datetime.now(datetime.timezone.utc).isoformat()
state['backupFailureStep']=os.environ.get('BACKUP_FAILURE_STEP','unknown')
fd,tmp=tempfile.mkstemp(prefix='.deployment-state-',dir=os.path.dirname(sys.argv[1]))
with os.fdopen(fd,'w',encoding='utf-8') as f: json.dump(state,f,indent=2)
os.replace(tmp,sys.argv[1])
PY
    fi
  fi
  if (( exit_status != 0 )) && [[ "$STATE_ACTIVE" == "false" && "$release_store_created" == "true" && -n "$release_store_dir" && -d "$release_store_dir" ]]; then
    rm -rf "$release_store_dir"
  fi
  rm -rf "$stage"
}
trap cleanup EXIT
tar -xzf "$archive" -C "$stage"
release_dir="$(find "$stage" -mindepth 3 -maxdepth 3 -type f -name manifest.json -print -quit | xargs dirname)"
[[ -n "$release_dir" && -r "$release_dir/manifest.json" ]] || fail "manifest.json not found"

release_id="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['releaseId'])
PY
)"
release_type="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8')).get('releaseType', 'APP_UPDATE'))
PY
)"
[[ "$release_type" == "FRONTEND_ONLY" || "$release_type" == "APP_UPDATE" || "$release_type" == "FULL_RELEASE" ]] \
  || fail "Unsupported release type: $release_type"
if [[ -r "$STATE_FILE" ]]; then
  prior_status="$(python3 - "$STATE_FILE" <<'PY'
import json,sys
try: print(json.load(open(sys.argv[1])).get('status','UNKNOWN'))
except Exception: print('CORRUPT')
PY
)"
  [[ "$prior_status" != "DEPLOYING" && "$prior_status" != "FAILED" ]] \
    || fail "Previous deployment is not closed (status=$prior_status). Run rollback-cogi.sh first."
fi

if [[ "$RELEASE_REF" != "latest" && "$release_id" != "$RELEASE_REF" ]]; then
  fail "Manifest Release ID does not match requested release"
fi

cd "$release_dir"
sha256sum -c SHA256SUMS.txt >/dev/null || fail "Internal artifact checksum mismatch"
for required in backend-source.tar.gz frontend-source.tar.gz docker-compose.backend.yml docker-compose.phase2.yml nginx.gateway.conf; do
  [[ -r "$required" ]] || fail "Required release artifact missing: $required"
done
approved_seeds="$(python3 - manifest.json <<'PY'
import json,sys
print('\n'.join(json.load(open(sys.argv[1], encoding='utf-8')).get('featureSeedCommands', [])))
PY
)"
expected_seeds=$'npm run seed:modules -- content vote\nnpm run seed:dhcd-major-dictionary'
[[ "$approved_seeds" == "$expected_seeds" ]] || fail "Release declares unsupported feature seed commands"

database_bytes="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d postgres -v ON_ERROR_STOP=1 -tAc "select pg_database_size('$DATABASE_NAME')")"
database_bytes="$(printf '%s' "$database_bytes" | tr -d '[:space:]')"
free_bytes="$(df -B1 --output=avail "$DEPLOYMENT_ROOT" | tail -1 | tr -d ' ')"
required_bytes=$(( $(stat -c%s backend-source.tar.gz) + $(stat -c%s frontend-source.tar.gz) + database_bytes + database_bytes / 2 + BUILD_EXTRA_SPACE_GB * 1024 * 1024 * 1024 ))
(( free_bytes > required_bytes )) || fail "Insufficient disk space"

for container in "$POSTGRES_CONTAINER" "$BACKEND_CONTAINER" "$FRONTEND_CONTAINER" "$NGINX_CONTAINER"; do
  docker inspect "$container" >/dev/null 2>&1 || fail "Required container missing: $container"
done
docker inspect "$POSTGRES_CONTAINER" --format '{{.State.Running}}' | grep -qx true || fail "PostgreSQL container is not running"
docker inspect "$BACKEND_CONTAINER" --format '{{.State.Running}}' | grep -qx true || fail "Backend container is not running"
docker inspect "$FRONTEND_CONTAINER" --format '{{.State.Running}}' | grep -qx true || fail "Frontend container is not running"
backend_database_name="$(docker inspect "$BACKEND_CONTAINER" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^DATABASE_NAME=//p' | tail -1)"
backend_database_schema="$(docker inspect "$BACKEND_CONTAINER" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^DATABASE_SCHEMA=//p' | tail -1)"
[[ "$backend_database_name" == "$DATABASE_NAME" ]] || fail "Backend container DATABASE_NAME does not match deployment config"
[[ "${backend_database_schema:-public}" == "$DATABASE_SCHEMA" ]] || fail "Backend container DATABASE_SCHEMA does not match deployment config"
for writer in ${EXTRA_WRITER_CONTAINERS:-}; do
  docker inspect "$writer" >/dev/null 2>&1 || fail "Configured writer container missing: $writer"
done

PSQL_ARGS=(-U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc)
database_identity="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql "${PSQL_ARGS[@]}" "select current_database() || ':' || current_schema()")"
database_identity="$(printf '%s' "$database_identity" | tr -d '[:space:]')"
[[ "$database_identity" == "$DATABASE_NAME:$DATABASE_SCHEMA" ]] || fail "Database identity mismatch: $database_identity"
database_instance="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select system_identifier::text from pg_control_system()" | tr -d '[:space:]')"
[[ "$database_instance" == "$EXPECTED_DATABASE_INSTANCE_ID" ]] || fail "PostgreSQL instance identity mismatch"
database_owner="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d postgres -v ON_ERROR_STOP=1 -tAc "select pg_catalog.pg_get_userbyid(datdba) from pg_database where datname='$DATABASE_NAME'" | tr -d '[:space:]')"
[[ "$database_owner" == "$DATABASE_OWNER" ]] || fail "Database owner mismatch before backup"

release_migrations_file="$(mktemp)"
python3 - "$release_dir/manifest.json" "$release_migrations_file" <<'PY'
import json,sys
manifest=json.load(open(sys.argv[1], encoding='utf-8'))
items=[]
for path in manifest.get('releaseMigrations', []):
    name=str(path).replace('\\','/').rsplit('/',1)[-1]
    if name:
        items.append(name)
open(sys.argv[2], 'w', encoding='utf-8').write('\n'.join(items))
PY
release_migrations=()
while IFS= read -r migration; do
  [[ -n "$migration" ]] || continue
  release_migrations+=("$migration")
  [[ "$migration" =~ ^20261219_00[12]_.+\.js$ || "$migration" =~ ^20261225_00[12]_.+\.js$ || "$migration" == "20261227_001_add_storage_resource_groups.js" || "$migration" == "20261227_002_add_sync_worker_toggle_to_storage_resource_groups.js" || "$migration" == "20261227_003_add_max_file_size_bytes_to_tenant_storages.js" ]] || fail "Release migration outside approved scope: $migration"
done < "$release_migrations_file"
pending_migrations=()
while IFS= read -r migration; do
  [[ -n "$migration" ]] || continue
  applied="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select 1 from strapi_migrations where name='$migration' limit 1" | tr -d '[:space:]')"
  if [[ "$applied" != "1" ]]; then pending_migrations+=("$migration"); fi
done < "$release_migrations_file"
if (( ${#pending_migrations[@]} > 0 )); then
  log "Pending approved migrations to run through Strapi lifecycle: ${pending_migrations[*]}"
else
  log "No pending approved release migrations"
fi

backend_image="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['backend']['image'])
PY
)"
frontend_image="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['frontend']['image'])
PY
)"
backend_source="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['backend']['sourceArtifact'])
PY
)"
frontend_source="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['frontend']['sourceArtifact'])
PY
)"

release_store_dir="$RELEASES/$release_id"
release_source_dir="$release_store_dir/source"
[[ ! -e "$release_store_dir" ]] || fail "Release build destination already exists: $release_store_dir"
mkdir -p "$release_source_dir"
release_store_created=true
tar -xzf "$release_dir/$backend_source" -C "$release_source_dir"
tar -xzf "$release_dir/$frontend_source" -C "$release_source_dir"

backend_build_context="$release_source_dir/cogi-admin"
frontend_build_context="$release_source_dir/cogi-framework"
[[ -r "$backend_build_context/Dockerfile" ]] || fail "Backend Dockerfile missing in source package"
[[ -r "$frontend_build_context/Dockerfile" ]] || fail "Frontend Dockerfile missing in source package"

backend_version="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['backend']['version'])
PY
)"
frontend_version="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['frontend']['version'])
PY
)"
build_time="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
git_head="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['gitHead'])
PY
)"

if [[ "$release_type" != "FRONTEND_ONLY" ]]; then
  log "Building backend image $backend_image without stopping Production"
  if command -v ionice >/dev/null 2>&1; then
    nice -n "$BUILD_NICE_LEVEL" ionice -c3 docker build \
      --build-arg "COGI_RELEASE_ID=$release_id" \
      --build-arg "COGI_GIT_COMMIT=$git_head" \
      --build-arg "COGI_BUILD_TIME=$build_time" \
      --build-arg "COGI_BACKEND_VERSION=$backend_version" \
      -t "$backend_image" "$backend_build_context"
  else
    nice -n "$BUILD_NICE_LEVEL" docker build \
      --build-arg "COGI_RELEASE_ID=$release_id" \
      --build-arg "COGI_GIT_COMMIT=$git_head" \
      --build-arg "COGI_BUILD_TIME=$build_time" \
      --build-arg "COGI_BACKEND_VERSION=$backend_version" \
      -t "$backend_image" "$backend_build_context"
  fi
  [[ $? -eq 0 ]] || fail "Backend image build failed; Production was not stopped"
fi

frontend_api_base_url="$(grep -E '^VITE_API_BASE_URL=' "$NGINX_ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
frontend_main_domain="$(grep -E '^VITE_MAIN_DOMAIN=' "$NGINX_ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
frontend_backend_url="$(grep -E '^VITE_BACKEND_URL=' "$NGINX_ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
log "Building frontend image $frontend_image without stopping Production"
if command -v ionice >/dev/null 2>&1; then
  nice -n "$BUILD_NICE_LEVEL" ionice -c3 docker build \
    --build-arg "VITE_API_BASE_URL=${frontend_api_base_url:-/api}" \
    --build-arg "VITE_MAIN_DOMAIN=$frontend_main_domain" \
    --build-arg "VITE_BACKEND_URL=$frontend_backend_url" \
    --build-arg "VITE_COGI_RELEASE_ID=$release_id" \
    --build-arg "VITE_COGI_FRONTEND_VERSION=$frontend_version" \
    --build-arg "VITE_COGI_RELEASE_TYPE=$release_type" \
    --build-arg "VITE_COGI_BUILD_TIME=$build_time" \
    --build-arg "VITE_COGI_GIT_COMMIT=$git_head" \
    -t "$frontend_image" "$frontend_build_context"
else
  nice -n "$BUILD_NICE_LEVEL" docker build \
    --build-arg "VITE_API_BASE_URL=${frontend_api_base_url:-/api}" \
    --build-arg "VITE_MAIN_DOMAIN=$frontend_main_domain" \
    --build-arg "VITE_BACKEND_URL=$frontend_backend_url" \
    --build-arg "VITE_COGI_RELEASE_ID=$release_id" \
    --build-arg "VITE_COGI_FRONTEND_VERSION=$frontend_version" \
    --build-arg "VITE_COGI_RELEASE_TYPE=$release_type" \
    --build-arg "VITE_COGI_BUILD_TIME=$build_time" \
    --build-arg "VITE_COGI_GIT_COMMIT=$git_head" \
    -t "$frontend_image" "$frontend_build_context"
fi
[[ $? -eq 0 ]] || fail "Frontend image build failed; Production was not stopped"

built_backend_id="$(docker image inspect "$backend_image" --format '{{.Id}}' 2>/dev/null || true)"
built_frontend_id="$(docker image inspect "$frontend_image" --format '{{.Id}}')"
[[ -n "$built_frontend_id" ]] || fail "Built frontend image identifier is missing"
if [[ "$release_type" != "FRONTEND_ONLY" && -z "$built_backend_id" ]]; then
  fail "Built backend image identifier is missing"
fi

state_backup_dir="$BACKUPS/$release_id"
[[ ! -e "$state_backup_dir" ]] || fail "Backup path already exists: $state_backup_dir"
python3 - "$STATE_FILE" "$release_id" "$state_backup_dir" <<'PY'
import json,sys,datetime,os,tempfile
state = {
  'deployReleaseId': sys.argv[2],
  'backupReleaseId': os.path.basename(sys.argv[3]),
  'backupPath': sys.argv[3],
  'status': 'DEPLOYING',
  'backupCompleted': False,
  'openedAtUtc': None,
  'startedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
}
fd,tmp=tempfile.mkstemp(prefix='.deployment-state-', dir=os.path.dirname(sys.argv[1]))
with os.fdopen(fd,'w',encoding='utf-8') as f:
  json.dump(state,f,indent=2)
os.replace(tmp,sys.argv[1])
PY
STATE_ACTIVE=true

log_file="$LOGS/deploy-$release_id.log"
exec > >(tee -a "$log_file") 2>&1
backup_dir="$state_backup_dir"
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"

old_release_id="$(docker inspect "$BACKEND_CONTAINER" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^COGI_RELEASE_ID=//p' | tail -1)"
old_backend_image="$(docker inspect "$BACKEND_CONTAINER" --format '{{.Image}}')"
old_frontend_image="$(docker inspect "$FRONTEND_CONTAINER" --format '{{.Image}}')"
if [[ -z "$old_release_id" || "$old_release_id" == "UNKNOWN" ]]; then
  old_release_id="legacy-${old_backend_image:0:12}"
fi

log "Stopping gateways and application writers"
gateway_was_running="$(docker inspect -f '{{.State.Running}}' "$NGINX_CONTAINER" 2>/dev/null || echo false)"
docker stop "$NGINX_CONTAINER"
docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" stop cogi-frontend
services_stopped=true
if [[ "$release_type" != "FRONTEND_ONLY" ]]; then
  docker compose --env-file "$BACKEND_ENV_FILE" -f "$BACKEND_COMPOSE" stop cogi-backend
  production_stopped=true
  for writer in ${EXTRA_WRITER_CONTAINERS:-}; do
    docker inspect "$writer" >/dev/null 2>&1 || fail "Configured writer container missing: $writer"
    docker stop "$writer"
  done
fi

if [[ "$release_type" == "FRONTEND_ONLY" ]]; then
  log "FRONTEND_ONLY: database backup and backend stop are intentionally skipped"
else
backup_step="pg_dump"
log "Backing up PostgreSQL custom-format dump"
docker exec -u postgres "$POSTGRES_CONTAINER" pg_dump -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -Fc -C -f "/tmp/cogi-$release_id.dump"
backup_step="copy_database_dump"
docker cp "$POSTGRES_CONTAINER:/tmp/cogi-$release_id.dump" "$backup_dir/database.dump"
[[ -s "$backup_dir/database.dump" ]] || fail "Database dump copy failed or produced empty file"
backup_step="verify_database_dump"
docker exec -u postgres "$POSTGRES_CONTAINER" pg_restore --list "/tmp/cogi-$release_id.dump" >/dev/null \
  || fail "PostgreSQL dump is not readable"
docker exec -u postgres "$POSTGRES_CONTAINER" rm -f "/tmp/cogi-$release_id.dump"
backup_step="dump_database_metadata"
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
" > "$backup_dir/database-metadata.json"
fi

log "Backing up current images and configuration"
if [[ "$release_type" != "FRONTEND_ONLY" ]]; then
  backup_step="save_backend_image"
  docker image save -o "$backup_dir/backend-image.tar" "$old_backend_image"
  [[ -s "$backup_dir/backend-image.tar" ]] || fail "Backend image backup failed or produced empty archive"
fi
backup_step="save_frontend_image"
docker image save -o "$backup_dir/frontend-image.tar" "$old_frontend_image"
[[ -s "$backup_dir/frontend-image.tar" ]] || fail "Frontend image backup failed or produced empty archive"
backup_step="copy_runtime_config"
cp "$BACKEND_COMPOSE" "$backup_dir/docker-compose.backend.yml"
cp "$FRONTEND_COMPOSE" "$backup_dir/docker-compose.phase2.yml"
cp "$BACKEND_ENV_FILE" "$backup_dir/backend.env"
cp "$NGINX_ENV_FILE" "$backup_dir/nginx.env"
cp "$(dirname "$FRONTEND_COMPOSE")/nginx.gateway.conf" "$backup_dir/nginx.gateway.conf"
export DATABASE_BACKED_UP=false
if [[ "$release_type" != "FRONTEND_ONLY" ]]; then export DATABASE_BACKED_UP=true; fi
python3 - "$backup_dir/manifest.json" "$old_release_id" "$old_backend_image" "$old_frontend_image" "$DATABASE_NAME" "$DATABASE_SCHEMA" "$DATABASE_OWNER" "$EXPECTED_DATABASE_INSTANCE_ID" <<'PY'
import json,sys,datetime,os
open(sys.argv[1], 'w', encoding='utf-8').write(json.dumps({
  'backupForReleaseId': sys.argv[2] or 'UNKNOWN',
  'backendImageId': sys.argv[3],
  'frontendImageId': sys.argv[4],
  'databaseName': sys.argv[5],
  'databaseSchema': sys.argv[6],
  'databaseOwner': sys.argv[7],
  'databaseInstanceIdentifier': sys.argv[8],
  'previousReleaseId': sys.argv[2] or 'UNKNOWN',
  'createdAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
  'databaseBackedUp': True if os.environ.get('DATABASE_BACKED_UP','false') == 'true' else False,
}, indent=2))
PY
printf '%s\n' "complete" > "$backup_dir/BACKUP_COMPLETE"
backup_step="write_backup_checksums"
(
  cd "$backup_dir"
  find . -maxdepth 1 -type f ! -name SHA256SUMS.txt -print0 \
    | sort -z \
    | xargs -0 sha256sum > SHA256SUMS.txt
)
if [[ "$release_type" != "FRONTEND_ONLY" ]]; then
  chmod 600 "$backup_dir/backend.env" "$backup_dir/nginx.env" "$backup_dir/database.dump"
else
  chmod 600 "$backup_dir/backend.env" "$backup_dir/nginx.env"
fi
python3 - "$STATE_FILE" <<'PY'
import json,sys,datetime,os,tempfile
state=json.load(open(sys.argv[1],encoding='utf-8'))
state['backupCompleted']=True
state['backupCompletedAtUtc']=datetime.datetime.now(datetime.timezone.utc).isoformat()
fd,tmp=tempfile.mkstemp(prefix='.deployment-state-',dir=os.path.dirname(sys.argv[1]))
with os.fdopen(fd,'w',encoding='utf-8') as f: json.dump(state,f,indent=2)
os.replace(tmp,sys.argv[1])
PY

[[ "$(docker image inspect "$backend_image" --format '{{.Id}}')" == "$built_backend_id" ]] || fail "Backend image changed after build"
[[ "$(docker image inspect "$frontend_image" --format '{{.Id}}')" == "$built_frontend_id" ]] || fail "Frontend image changed after build"
artifact_checksum="$(sha256sum "$archive" | awk '{print $1}')"
deployed_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

cat > "$release_dir/backend.override.yml" <<EOF
$(cat "$DEPLOYMENT_ROOT/scripts/compose.backend.release.override.yml")
EOF
cat > "$release_dir/frontend.override.yml" <<EOF
$(cat "$DEPLOYMENT_ROOT/scripts/compose.frontend.release.override.yml")
EOF

export COGI_BACKEND_IMAGE="$backend_image"
export COGI_FRONTEND_IMAGE="$frontend_image"
export COGI_DEPLOYED_AT="$deployed_at"
export COGI_ARTIFACT_SHA256="$artifact_checksum"
export COGI_FRONTEND_VERSION="$(python3 - "$release_dir/manifest.json" <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))['frontend']['version'])
PY
)"
export COGI_FRONTEND_RELEASE_ID="$release_id"
export COGI_BACKEND_IMAGE_REF="$backend_image"
export COGI_FRONTEND_IMAGE_REF="$frontend_image"

upsert_env_file_var "$BACKEND_ENV_FILE" "COGI_BACKEND_IMAGE" "$backend_image"
upsert_env_file_var "$NGINX_ENV_FILE" "COGI_FRONTEND_IMAGE" "$frontend_image"

if [[ "$release_type" != "FRONTEND_ONLY" ]]; then
  log "Starting release backend"
  docker compose --env-file "$BACKEND_ENV_FILE" -f "$BACKEND_COMPOSE" -f "$release_dir/backend.override.yml" up -d --no-build cogi-backend
  for _ in $(seq 1 60); do
    [[ "$(docker inspect -f '{{.State.Health.Status}}' "$BACKEND_CONTAINER" 2>/dev/null || true)" == "healthy" ]] && break
    sleep 5
  done
  [[ "$(docker inspect -f '{{.State.Health.Status}}' "$BACKEND_CONTAINER")" == "healthy" ]] || fail "Backend failed healthcheck; backups retained at $backup_dir"
fi

log "Starting release frontend"
docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" -f "$release_dir/frontend.override.yml" up -d --no-build cogi-frontend
for _ in $(seq 1 30); do
  [[ "$(docker inspect -f '{{.State.Health.Status}}' "$FRONTEND_CONTAINER" 2>/dev/null || true)" == "healthy" ]] && break
  sleep 3
done
[[ "$(docker inspect -f '{{.State.Health.Status}}' "$FRONTEND_CONTAINER")" == "healthy" ]] || fail "Frontend failed healthcheck; backups retained at $backup_dir"

if [[ "$release_type" != "FRONTEND_ONLY" ]]; then
  running_backend_image_id="$(docker inspect -f '{{.Image}}' "$BACKEND_CONTAINER")"
  [[ "$running_backend_image_id" == "$built_backend_id" ]] || fail "Running backend container image ID does not match release image"
fi
running_frontend_image_id="$(docker inspect -f '{{.Image}}' "$FRONTEND_CONTAINER")"
[[ "$running_frontend_image_id" == "$built_frontend_id" ]] || fail "Running frontend container image ID does not match release image"

if [[ "$release_type" != "FRONTEND_ONLY" && ${#release_migrations[@]} -gt 0 ]]; then
  for migration in "${release_migrations[@]}"; do
    applied="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select 1 from strapi_migrations where name='$migration' limit 1" | tr -d '[:space:]')"
    [[ "$applied" == "1" ]] || fail "Release migration was not applied: $migration"
  done

  has_vote_v2_reset=false
  has_vote_v2_display_mode=false
  for migration in "${release_migrations[@]}"; do
    [[ "$migration" == "20261225_001_vote_v2_reset_and_schema.js" ]] && has_vote_v2_reset=true
    [[ "$migration" == "20261225_002_vote_v2_add_category_display_mode.js" ]] && has_vote_v2_display_mode=true
  done

  if [[ "$has_vote_v2_reset" == "true" ]]; then
    vote_categories_exists="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select 1 from information_schema.tables where table_schema=current_schema() and table_name='vote_categories' limit 1" | tr -d '[:space:]')"
    vote_ballot_drafts_exists="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select 1 from information_schema.tables where table_schema=current_schema() and table_name='vote_ballot_drafts' limit 1" | tr -d '[:space:]')"
    [[ "$vote_categories_exists" == "1" && "$vote_ballot_drafts_exists" == "1" ]] || fail "Vote v2 schema validation failed after migration"
  fi

  if [[ "$has_vote_v2_display_mode" == "true" ]]; then
    vote_display_mode_exists="$(docker exec -u postgres "$POSTGRES_CONTAINER" psql -U "$DATABASE_ADMIN_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -tAc "select 1 from information_schema.columns where table_schema=current_schema() and table_name='vote_categories' and column_name='display_mode' limit 1" | tr -d '[:space:]')"
    [[ "$vote_display_mode_exists" == "1" ]] || fail "Vote category display_mode column is missing after migration"
  fi
fi

docker exec "$BACKEND_CONTAINER" node -e "const http=require('http');http.get('http://127.0.0.1:1337/admin',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))"
docker exec "$FRONTEND_CONTAINER" wget -qO- http://127.0.0.1/ >/dev/null

rm -f "$release_migrations_file"

if [[ "$KEEP_MAINTENANCE" != "true" ]]; then
  docker compose --env-file "$NGINX_ENV_FILE" -f "$FRONTEND_COMPOSE" -f "$release_dir/frontend.override.yml" up -d --no-build cogi-nginx-gateway
  python3 - "$STATE_FILE" <<'PY'
import json,sys,datetime,os,tempfile
state=json.load(open(sys.argv[1],encoding='utf-8'))
state['openedAtUtc']=datetime.datetime.now(datetime.timezone.utc).isoformat()
fd,tmp=tempfile.mkstemp(prefix='.deployment-state-',dir=os.path.dirname(sys.argv[1]))
with os.fdopen(fd,'w',encoding='utf-8') as f: json.dump(state,f,indent=2)
os.replace(tmp,sys.argv[1])
PY
  for writer in ${EXTRA_WRITER_CONTAINERS:-}; do docker start "$writer"; done
fi

mkdir -p "$RELEASES/$release_id/package"
cp -a "$release_dir/." "$RELEASES/$release_id/package/"
python3 - "$RELEASES/$release_id/build-images.json" "$built_backend_id" "$built_frontend_id" "$backend_image" "$frontend_image" <<'PY'
import json,sys
open(sys.argv[1], 'w', encoding='utf-8').write(json.dumps({
  'backendImageId': sys.argv[2],
  'frontendImageId': sys.argv[3],
  'backendImage': sys.argv[4],
  'frontendImage': sys.argv[5],
}, indent=2))
PY
printf '%s\n' "$release_id" > "$DEPLOYMENT_ROOT/current-release-id"
python3 - "$STATE_FILE" "$KEEP_MAINTENANCE" <<'PY'
import json,sys,datetime,os,tempfile
state=json.load(open(sys.argv[1],encoding='utf-8'))
state['status']='COMPLETED_MAINTENANCE' if sys.argv[2].lower()=='true' else 'COMPLETED_OPEN'
state['completedAtUtc']=datetime.datetime.now(datetime.timezone.utc).isoformat()
if sys.argv[2].lower()!='true': state['openedAtUtc']=datetime.datetime.now(datetime.timezone.utc).isoformat()
fd,tmp=tempfile.mkstemp(prefix='.deployment-state-',dir=os.path.dirname(sys.argv[1]))
with os.fdopen(fd,'w',encoding='utf-8') as f: json.dump(state,f,indent=2)
os.replace(tmp,sys.argv[1])
PY
log "Deployment completed: $release_id"
if [[ "$KEEP_MAINTENANCE" == "true" ]]; then
  log "Maintenance mode retained: nginx gateway remains stopped"
fi
