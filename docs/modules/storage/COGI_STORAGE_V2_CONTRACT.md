# COGI Storage V2 Contract

## Scope
- Shared infrastructure for all tenant modules.
- Keep existing Storage API URLs and authorization behavior.
- S3 remains source of truth for S3-backed files.
- Local cache is reconstructable optimization layer.

## API Contract
- Keep `GET /api/storage/files/:id/download` behavior compatible.
- Private file still requires existing auth/token policy.
- Upload/list/delete/restore endpoints unchanged.
- New platform admin cache endpoints:
  - `POST /api/platform/storage/cache/cleanup-expired`
  - `POST /api/platform/storage/cache/clear-tenant/:tenantId`
  - `POST /api/platform/storage/cache/clear-all`
  - Require admin middleware and `confirm` in body.

## Authorization Contract
- Authorization is evaluated before serving file (including cache hit).
- Cache never bypasses tenant/user visibility checks.
- Public/private semantics preserved.

## Scheduler Contract
- Shared scheduler for S3 operations: GET/HEAD/PUT/DELETE.
- Foreground queue priority over background queue.
- Bounded queue + queue timeout + backpressure error.
- Config-driven concurrency/rate/retry/circuit breaker.
- Scope explicitly `process` (not distributed limiter).

## Retry/Circuit Contract
- Retry with exponential backoff + jitter.
- Respect retry budget (`STORAGE_S3_MAX_ATTEMPTS`).
- No infinite retry.
- Circuit states: `CLOSED`, `OPEN`, `HALF_OPEN`.

## Cache Contract
- Cache identity includes tenant/provider/bucket/objectKey/objectVersion.
- Atomic write via temp file + rename.
- Cache eviction must not delete source object on S3.
- Cache miss fallback to S3 path with scheduler.
- Cache write failure must not fail successful delivery path.

## Metrics Contract
- Process-scope in-memory metrics:
  - Total/success/failure/retry/throttle counts.
  - Per-operation latency avg/p95 (sample based).
- Exposed in platform system info as process metrics.

## Logging/Security Contract
- Structured storage error payload with taxonomy:
  - THROTTLING, TIMEOUT, NETWORK_ERROR, PROVIDER_UNAVAILABLE, ACCESS_DENIED, OBJECT_NOT_FOUND, UNKNOWN_ERROR
- Sensitive fields masked in storage logs:
  - jwt, token, mediaToken, access_token, signature, credentials, authorization.

## Multi-instance & Blue-Green Limitations
- Scheduler/cache/metrics in current implementation are per-process.
- No distributed fairness/rate limiting without external coordination service.
- Shared-cache race is mitigated by atomic write but not globally serialized.

