# COGI Release Management v1.0

## Once-only Ubuntu setup

1. Upload `deployment/` to the Production host.
2. Run:

```bash
sudo bash deployment/install-ubuntu.sh
sudo nano /etc/cogi/deployment/deployment.env
```

3. Confirm container names, compose paths, database name/schema and expected database identity from the running system.
4. `install-ubuntu.sh` makes only `/opt/cogi/deployment/incoming` writable by the upload user. Scripts, releases, backups and logs remain controlled by root.

## Windows publish

Copy the example configuration:

```powershell
Copy-Item .\deployment\publish.config.psd1.example .\deployment\publish.config.psd1
```

Set SSH host/incoming path, then publish:

```powershell
powershell -ExecutionPolicy Bypass -File .\deployment\publish-cogi.ps1
```

The script packages backend/frontend source plus lockfiles/Dockerfiles, compares source against the manifest of the release currently running in Production, creates a manifest and SHA-256 files, and uploads the archive without deploying it. It does not use Docker Desktop, WSL or Windows Docker Engine.

Package without upload:

```powershell
powershell -ExecutionPolicy Bypass -File .\deployment\publish-cogi.ps1 `
  -ReleaseId 20261220-001 `
  -NoUpload
```

Upload that exact package later without rebuilding or changing the Release ID:

```powershell
powershell -ExecutionPolicy Bypass -File .\deployment\publish-cogi.ps1 `
  -ReleaseId 20261220-001 `
  -UploadOnly
```

## Ubuntu deploy

```bash
sudo /opt/cogi/deployment/scripts/deploy-cogi.sh \
  /etc/cogi/deployment/deployment.env \
  20261220-001
```

Use `latest` to select the newest source archive. The Ubuntu script first extracts into a release-specific source directory and builds backend/frontend images with low CPU priority. A failed image build leaves the current Production containers running unchanged. Only after both image IDs pass verification does the script enter maintenance mode.
Optional Vite variables may be absent from `nginx.env`; the build keeps the existing frontend default in that case.

Set `KEEP_MAINTENANCE=true` in deployment config to leave the gateway and background writers stopped after automated checks.

Before stopping anything, deployment records `deployment-state.json`. Failed or partial deployments are therefore selected correctly by the default rollback command.
If backup fails before system update, deploy restarts the previous backend/frontend/gateway and records `BACKUP_FAILED_OLD_VERSION_RESTORED` without restoring the database.

## Ubuntu rollback

```bash
sudo /opt/cogi/deployment/scripts/rollback-cogi.sh \
  /etc/cogi/deployment/deployment.env \
  20261220-001
```

If the gateway has been reopened to users, restoring the pre-deploy database may lose data created after deployment. The script stops unless the final argument is explicitly `yes`:

```bash
sudo /opt/cogi/deployment/scripts/rollback-cogi.sh \
  /etc/cogi/deployment/deployment.env \
  20261220-001 \
  yes
```

## Safety properties

- Release scope is checked from `release-scope.json`.
- Source config, `.env` files, development credentials and databases are not packaged.
- All release artifacts and backups have SHA-256 checksums.
- Deploy and rollback use the same `flock`.
- Database backups use `pg_dump` custom format and are verified with `pg_restore --list`.
- Backup and restore run as OS user `postgres` inside the PostgreSQL container.
- Backups are never pruned automatically.
- Deployment preflight verifies both database identity and PostgreSQL `system_identifier`.
- Approved pending migrations are listed before deployment; Strapi applies them through normal backend startup.
- Deployment success requires post-start image ID verification: running backend/frontend containers must match the release image IDs that were built for that release.
- Deployment now verifies release migrations are recorded in `strapi_migrations`; for Vote v2 releases it also verifies required schema objects (`vote_categories`, `vote_ballot_drafts`, and `vote_categories.display_mode` when applicable).
- Feature seed is not executed automatically. Product Owner runs existing seed commands manually if required.
- Rollback drops/recreates only the configured Production database name, then restores the full pre-deploy custom-format archive. This removes tables and schema objects created after the backup.
- Immediately before rollback, a separate rescue dump of the current Production database is created and verified.
- Deploy now persists `COGI_BACKEND_IMAGE` and `COGI_FRONTEND_IMAGE` into runtime env files so compose-managed restarts keep the release image references instead of falling back to legacy `phase1/phase2` tags.
- If deployment fails before backup completion, recovery now restarts services using the previous image IDs instead of relying on legacy compose defaults.
- Deployment state now records `backupFailureStep` when backup fails before completion, helping root-cause analysis without changing application data.

## Approved database migration scope

The approved release scope currently includes these PostgreSQL migrations:

Vote scope:

- `20261219_001_add_vote_foundation_tables.js`
- `20261219_002_vote_foundation_r1_constraints.js`
- `20261225_001_vote_v2_reset_and_schema.js`
- `20261225_002_vote_v2_add_category_display_mode.js`

Storage V2 scope:

- `20261227_001_add_storage_resource_groups.js`
- `20261227_002_add_sync_worker_toggle_to_storage_resource_groups.js`
- `20261227_003_add_max_file_size_bytes_to_tenant_storages.js`

`20261225_001` is the agreed Vote v2 reset migration used to remove old Vote v1 test data and establish the Vote v2 schema baseline. `20261225_002` and the Storage V2 migration set above are additive/non-destructive in schema behavior. Rollback still restores the full pre-deploy database backup rather than running migration `down()` methods.

## Retention

No script prunes backups automatically. Before Production approval, estimate the combined size of:

- the custom-format database dump,
- two Docker image archives,
- deployment configuration backup.

Product Owner should decide a count/time-based retention policy only after the first backup sizes are observed.

## Verification limits

The repository verifies the current compose/container names documented in this bundle:

- `cogi-backend`
- `cogi-frontend`
- `cogi-nginx-gateway`
- PostgreSQL container: `cogi-postgres`
- Production database: `cogi_framework`
- Schema: `public`
- Application database user: `cogi_user`
- PostgreSQL instance system identifier: `7716819478870753318`

These values were verified by Product Owner on `cogi-prod-01`. The deployment scripts do not target `cogi_framework_before_cutover`, `cogi-postgres-verify`, or staging containers.

## Three-script operation

The operational scripts remain:

1. `publish-cogi.ps1`
2. `deploy-cogi.sh`
3. `rollback-cogi.sh`

`install-ubuntu.sh` is only an initial installation helper.
