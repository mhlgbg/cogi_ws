# Survey Assignment Deduplication – Production Rollout Runbook (Phase 2C)

> Scope: **prepare and execute safely on production when approved**.  
> This runbook does **not** auto-deploy production and does **not** delete/reset survey history.

## 1) Preconditions and safety model

- Backend: Strapi v5 (Blue-Green), PostgreSQL, multitenant.
- Required phases already merged:
  - 2A: `dedupe_key` model + backfill tooling.
  - 2B: unique/check protection + race handling + lifecycle sync.
- All commands below run from folder: [cogi-admin/](E:/Codes/cogi_ws/cogi-admin).
- Windows Server compatible (PowerShell examples).

## 2) Scripts and purpose

- Readiness snapshot (read-only):  
  [survey-assignment-dedupe-readiness.js](E:/Codes/cogi_ws/cogi-admin/scripts/survey-assignment-dedupe-readiness.js)
- Backfill (dry-run/apply):  
  [backfill-survey-assignment-dedupe-key.js](E:/Codes/cogi_ws/cogi-admin/scripts/backfill-survey-assignment-dedupe-key.js)
- Precheck + activate index/constraint:  
  [manage-survey-assignment-dedupe-protection.js](E:/Codes/cogi_ws/cogi-admin/scripts/manage-survey-assignment-dedupe-protection.js)
- Rollback (manual-confirm only):  
  [rollback-survey-assignment-dedupe-protection.js](E:/Codes/cogi_ws/cogi-admin/scripts/rollback-survey-assignment-dedupe-protection.js)
- Periodic health check (read-only):  
  [survey-assignment-dedupe-health-check.js](E:/Codes/cogi_ws/cogi-admin/scripts/survey-assignment-dedupe-health-check.js)
- SQL audit pack (read-only):  
  [survey-assignment-dedupe-audit.psql](E:/Codes/cogi_ws/cogi-admin/scripts/sql/survey-assignment-dedupe-audit.psql)

## 3) Step-by-step rollout

## Step 0 – Preparation

1. Confirm target DB is production (host, db name, credentials, network).
2. Confirm deployed git SHA and artifact version.
3. Capture baseline:
   - app error rate,
   - assignment create/import/restore volume,
   - DB free disk and DB size.
4. Take DB backup and **verify restore drill**.
5. Confirm operator, approver, and rollback owner.
6. Run readiness snapshot:

```powershell
node scripts/survey-assignment-dedupe-readiness.js
```

Save JSON output to change ticket.

## Step 1 – Compatible schema rollout

1. Apply migration adding nullable `dedupe_key` only:
   - [20261116_001_add_survey_assignment_dedupe_key.js](E:/Codes/cogi_ws/cogi-admin/database/migrations/20261116_001_add_survey_assignment_dedupe_key.js)
2. Do **not** create unique index yet.
3. Confirm column exists:
   - via readiness script output `dedupeKeyColumnExists = true`.

## Step 2 – Compatible code rollout (Blue-Green)

1. Deploy code containing:
   - canonical dedupe key generation in create/import/restore,
   - lifecycle sync for default Strapi writes,
   - 409 mapping for dedupe conflicts.
2. Health check app startup and survey read APIs.
3. Verify one test assignment create in non-student test tenant if available.
4. Blue-Green rule:
   - After DB protection is enabled, **do not** switch traffic back to old version lacking dedupe-key logic.

## Step 3 – Backfill

1. Dry-run first:

```powershell
node scripts/backfill-survey-assignment-dedupe-key.js --target-env=production
```

2. Review `scanned/updated/unchanged/anomalyCount`.
3. If acceptable, apply:

```powershell
node scripts/backfill-survey-assignment-dedupe-key.js --apply --confirm-apply --allow-production --target-env=production
```

4. Persist output JSON in rollout evidence.

## Step 4 – Precheck (hard gate)

Run:

```powershell
node scripts/manage-survey-assignment-dedupe-protection.js --target-env=production
```

Must be zero blockers:
- `activeMissingDedupeKey = 0`
- `activeEmptyDedupeKey = 0`
- `activeInvalidFormatDedupeKey = 0`
- `activeDuplicateGroups = 0`

If any blocker > 0: **STOP**. Do not activate index.

## Step 5 – Controlled write freeze (Assignment-only)

Goal: freeze assignment write paths only (not full survey answering if avoidable).

Supported app-level freeze flag:

```powershell
SURVEY_ASSIGNMENT_WRITE_FREEZE=true
```

This blocks:
- manual create (`POST /survey-assignments`)
- import (`POST /survey-campaigns/import-assignments`)
- restore single/filter
- filtered delete

During freeze:
1. Disable assignment-related jobs/automations (if any).
2. Ensure no active import/create/restore process remains.
3. Keep read/report APIs available.

## Step 6 – Final checks and activate DB protection

Inside freeze window:

1. Optional re-backfill apply (only if needed).
2. Re-run precheck.
3. Add CHECK NOT VALID:

```powershell
node scripts/manage-survey-assignment-dedupe-protection.js --apply-constraint --confirm-change --allow-production --target-env=production
```

4. Create UNIQUE INDEX CONCURRENTLY:

```powershell
node scripts/manage-survey-assignment-dedupe-protection.js --apply-index --confirm-change --allow-production --target-env=production
```

5. If index exists INVALID, explicit recovery:

```powershell
node scripts/manage-survey-assignment-dedupe-protection.js --apply-index --drop-invalid-index --confirm-change --allow-production --target-env=production
```

6. Validate CHECK:

```powershell
node scripts/manage-survey-assignment-dedupe-protection.js --validate-constraint --confirm-change --allow-production --target-env=production
```

7. Re-run precheck and readiness snapshot.
8. Verify:
   - index `indisvalid = true`, `indisready = true`
   - constraint `convalidated = true`

## Step 7 – Unfreeze and functional verification

1. Remove freeze flag.
2. Verify:
   - manual create normal flow,
   - import (new + existing rows),
   - restore conflict returns 409,
   - response/answer history unchanged.
3. Do not run destructive tests on real student data.

## Step 8 – Monitoring

Minimum telemetry:
- HTTP 409 (duplicate business conflict)
- PostgreSQL `23505` (unique violation)
- PostgreSQL `23514` (check violation)
- import skipped/existing count
- assignment created count
- active duplicate groups (from health/precheck)
- active missing/invalid dedupe_key
- lifecycle/restore transaction errors

Recommended dimensions:
- `tenantId`, `campaignId`, `operation`, `errorCode`, `requestId`
- Never log PII or response/answer content.

Cadence:
- First 24h: every 30–60 minutes.
- Next 7 days: at least daily.

Health check command:

```powershell
node scripts/survey-assignment-dedupe-health-check.js --window-hours=24
```

---

## 4) Rollback playbook (manual confirmation required)

### Case A – Rollback code before DB protection enabled

- Safe to rollback app code if unique/check not active yet.

### Case B – Rollback code after DB protection enabled

- Only rollback to a version that still writes valid `dedupeKey`.
- If old version does not support dedupe key, keep freeze active or keep new version.

### Case C – Backfill failure

- Stop apply mode, inspect anomaly output, fix data/link issues, rerun dry-run then apply.

### Case D – CREATE INDEX CONCURRENTLY fails / INVALID index

- Investigate blockers and rerun with explicit invalid-index drop option.
- Do not drop valid index.

### Case E – Constraint validate failure

- Keep NOT VALID constraint, fix bad active rows, rerun validate.

### Case F – Application errors after unfreeze

- Re-enable freeze flag quickly.
- Triage logs, decide code rollback vs hotfix.

### Rollback commands (only when approved)

```powershell
node scripts/rollback-survey-assignment-dedupe-protection.js --drop-constraint --confirm-rollback --allow-production --target-env=production
node scripts/rollback-survey-assignment-dedupe-protection.js --drop-index --confirm-rollback --allow-production --target-env=production
```

> Dropping index/constraint reduces protection and requires explicit manual approval.

---

## 5) GO / NO-GO criteria

## GO only if all true

- Readiness snapshot clean for schema expectations.
- Backfill done with `anomalyCount` accepted and documented.
- Precheck blockers all zero.
- Index valid+ready, constraint validated.
- Smoke tests pass after unfreeze.
- Monitoring and on-call owner confirmed.

## NO-GO if any true

- Active duplicate groups > 0.
- Missing/empty/invalid active dedupe key > 0.
- Broken link anomalies unresolved.
- Cannot guarantee Blue-Green target stays on dedupe-compatible code.
- Backup/restore not verified.
