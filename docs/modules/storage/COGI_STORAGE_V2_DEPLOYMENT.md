# COGI Storage V2 Deployment & Rollback

## Deployment Checklist
1. Build backend artifact with Storage V2 changes.
2. Set/verify env flags:
   - cache dir/limits
   - scheduler limits
   - circuit breaker toggle
   - HTTP cache/metrics toggles
3. Ensure bind mount includes cache path persistence:
   - host `/srv/cogi/storage/cache`
   - container `/app/storage/cache`
4. Run smoke checks on:
   - public/private media download
   - article/resource import media flow
   - platform system info storage section
5. Monitor:
   - scheduler queue depth
   - throttling/retry counters
   - cache hit ratio

## Feature-Flag Rollout Order
1. Enable metrics/logging first.
2. Enable shared scheduler/client manager.
3. Enable local cache.
4. Enable HTTP cache behavior.

## Rollback Procedure
1. Disable features by env flags (no data loss):
   - `STORAGE_CACHE_ENABLED=false`
   - `STORAGE_SCHEDULER_ENABLED=false`
   - `STORAGE_CIRCUIT_BREAKER_ENABLED=false`
   - `STORAGE_HTTP_CACHE_ENABLED=false`
2. Redeploy backend with flags only (no schema migration required).
3. Keep S3 objects + file assets unchanged.
4. If needed, clear cache with admin endpoint (optional, non-destructive to S3).

## Security Notes
- Do not log raw query token/signature fields.
- Keep authorization path unchanged before delivery.
- Never expose private cache via public static route.

## Known Limits
- Scheduler/cache/metrics are process-scoped.
- No distributed limiter/coordinator in current implementation.
- Multi-instance fairness is best-effort per process.

