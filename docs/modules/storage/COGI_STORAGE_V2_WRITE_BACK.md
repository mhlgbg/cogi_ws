# COGI Storage V2 – Write-back Architecture (Phase 7)

## 1) Scope and Contract
- Keep stable URL contract (`/api/storage/files/:id/download`).
- Business modules do not distinguish Pending/Cache/S3 sources.
- Storage Service owns upload, sync, delivery, and recovery lifecycle.

## 2) Write-back Architecture
- Storage modes:
  - `LOCAL`
  - `S3_SYNC`
  - `S3_WRITE_BACK`
- `S3_WRITE_BACK` flow:
  1. Validate tenant + authorization + admission limits.
  2. Persist file to Pending Storage with atomic temp-write + rename.
  3. Create File Asset + durable sync job.
  4. Return accepted response to caller.
  5. Background worker syncs to S3 using shared scheduler/client.

## 3) Persistent Sync Queue (PostgreSQL)
- Migration: `cogi-admin/database/migrations/20261226_001_add_storage_writeback_tables.js`
- Queue states:
  - `PENDING`, `SYNCING`, `RETRY_WAIT`, `SYNCED`, `FAILED`, `CANCELLED`
- Includes lease owner/expiration, attempts, retry time, and error classification.
- Supports crash-safe claiming and multi-instance worker coordination.

## 4) Unified Read Resolver
- Delivery checks file authorization first.
- For unsynced S3 assets with valid pending copy, serves from Pending Storage.
- Otherwise follows cache/S3/local resolver path.
- Keeps ETag/Last-Modified and conditional request behavior.

## 5) Pending Storage Lifecycle
- Pending root is independent from read cache.
- Durable write: temp file + fsync + atomic rename.
- No cache eviction policies apply to pending files.
- Pending file is deleted only after `SYNCED` confirmation.

## 6) Worker Coordination and Recovery
- Worker bootstrap: `cogi-admin/src/bootstrap/storage-sync-worker.ts`
- Started/stopped by app lifecycle in `cogi-admin/src/index.ts`.
- Uses shared scheduler (`background` priority), retry/backoff, lease heartbeat.
- Handles restart/re-claim for in-flight jobs.
- Auto-recovers expired `SYNCING` leases into `RETRY_WAIT` and re-claims safely.
- Applies sync-job timeout (`STORAGE_SYNC_WORKER_JOB_TIMEOUT_MS`) to contain stuck uploads.
- Before retrying uncertain PUT results, checks S3 object existence (HEAD) for safe idempotent recovery.
- On successful sync, warms local read cache from pending payload before deleting pending file.

## 7) System Info and Admin Operations
- Backend APIs:
  - `GET /platform/storage/sync-jobs`
  - `POST /platform/storage/sync-jobs/:jobId/retry`
  - `POST /platform/storage/sync-jobs/:jobId/cancel`
  - `POST /platform/storage/sync-worker/pause`
  - `POST /platform/storage/sync-worker/resume`
- Frontend System Info page shows sync/pending/cache status and basic controls.
- Runtime observability includes:
  - Circuit breaker transitions (`OPEN -> HALF_OPEN -> CLOSED`) and transition counters.
  - Circuit-delay counters (requests delayed by internal gatekeeping while upstream is unstable).
  - Half-open probe counters (sent/succeeded/failed) to verify recovery attempts are actually reaching S3.
  - Queue age metrics (`oldestPendingAgeSeconds`, `oldestRetryWaitAgeSeconds`) and latest successful sync timestamp.
- Scheduler runtime logs are emitted as sanitized structured JSON:
  - `circuit transition`: `previousState`, `nextState`, `reason`, `failureCount`, `cooldownUntil`.
  - `request failed`: operation, tenant/job/file context, duration, sanitized error info, upstream status/request-id, circuit state, dispatch flag, attempt.
  - `request delayed by circuit gatekeeping`: delay reason and next allowed retry timestamp.

## 8) Backup and Data Protection
- Pending Storage contains business data not yet durable on S3.
- Must be included in backup/recovery policy.
- Do not claim S3-level durability before sync completion.
- When pending write cannot be guaranteed, upload must fail explicitly.

## 9) Rollout and Rollback
- Rollout via storage mode + feature flags per tenant/config.
- Do not auto-migrate old files into pending area.
- Rollback must account for pending unsynced files to avoid data loss.

## 10) Current Implementation Status
- Implemented in code:
  - migration, pending service, durable queue service, worker bootstrap,
  - controller/routes for sync operations,
  - system-info exposure + frontend controls,
  - read resolver support for pending delivery.
- Validation completed:
  - `cogi-admin` build: pass
  - `cogi-framework` build: pass
  - `test:storage-v2-core`: pass
  - `test:tenant-storage-upload-access`: pass
- Remaining for release review:
  - full integration/regression scenarios from Phase 7 acceptance checklist.
