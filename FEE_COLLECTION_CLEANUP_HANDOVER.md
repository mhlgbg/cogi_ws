# Fee Collection Cleanup – LOCAL Handover

## 1. Files created or changed

Created:

- [cleanup-fee-collection.js](/E:/Codes/cogi_ws/cogi-admin/scripts/cleanup-fee-collection.js)
- [cleanup-fee-collection.test.js](/E:/Codes/cogi_ws/cogi-admin/scripts/cleanup-fee-collection.test.js)
- [CLEANUP_FEE_COLLECTION.md](/E:/Codes/cogi_ws/cogi-admin/docs/CLEANUP_FEE_COLLECTION.md)

Updated:

- [package.json](/E:/Codes/cogi_ws/cogi-admin/package.json)
- [.gitignore](/E:/Codes/cogi_ws/.gitignore)

## 2. Script behavior

The script:

- defaults to dry-run;
- reads database configuration from `.env` or `DATABASE_URL`;
- accepts `--tenant=cogi,vtf`;
- requires explicit database and scope confirmations for execute;
- creates a `pg_dump` backup before execute;
- uses a PostgreSQL transaction and advisory lock;
- deletes only tenant-scoped fee records and direct relation links;
- does not use cascade;
- does not delete Learner, User, Class, Enrollment, Teacher, Tenant, Permission or unrelated payments.

## 3. LOCAL dry-run result

Connected database:

- host: `127.0.0.1`
- port: `5432`
- database: `cogi_fw5`
- tenant scope: `cogi`, `vtf`

Before cleanup:

| Table | Expected delete |
|---|---:|
| `fee_sheets` | 90 |
| `fee_items` | 4064 |
| `payment_allocations` | 3942 |
| `payments` | 2044 |

Legacy `fee_sheet_classes` table was not present.

Warnings:

- tenant `dhcd` had 1 FeeSheet and was outside cleanup scope;
- no cross-tenant allocation issue;
- no unknown inbound foreign-key dependencies.

## 4. LOCAL backup

Custom PostgreSQL backup:

`E:\Codes\cogi_ws\backups\fee-cleanup\cogi_fw5-fee-cleanup-2026-12-14T13-24-33-910Z.dump`

Size: `151,823,401` bytes.

## 5. LOCAL cleanup result

Committed deletes:

| Table | Deleted |
|---|---:|
| `fee_sheets` | 90 |
| `fee_items` | 4064 |
| `payment_allocations` | 3942 |
| `payments` | 2044 |
| legacy `fee_sheet_classes` | 0 |

Post-cleanup data:

- FeeSheet: 1
- FeeItem: 0
- Payment: 0
- PaymentAllocation: 0
- Learner: 38291
- Class: 64
- Enrollment: 1154
- Tenant: 138

The remaining FeeSheet belongs to `dhcd`; it was outside `cogi,vtf` scope.

## 6. Verification

Passed:

- cleanup script syntax;
- 3 argument unit tests;
- dry-run;
- execute transaction;
- idempotent post-cleanup dry-run;
- shared-entity count verification;
- backend `/api/fee-sheets` route responded;
- frontend `/fee-sheets` route loaded;
- rollback-only database smoke created and verified one FeeSheet and one FeeItem using direct `FeeSheet -> FeeItem` relations.

The smoke transaction was rolled back; no smoke records remain.

## 7. Ubuntu production commands

Dry-run:

```bash
cd /srv/cogi/cogi-admin
npm run cleanup:fee-collection -- \
  --dry-run \
  --target-env=production \
  --tenant=cogi,vtf
```

Execute:

```bash
cd /srv/cogi/cogi-admin
npm run cleanup:fee-collection -- \
  --execute \
  --target-env=production \
  --allow-production \
  --tenant=cogi,vtf \
  --confirm-database=<PRODUCTION_DATABASE_NAME> \
  --confirm-scope=cogi,vtf \
  --backup-dir=/srv/cogi/backups/fee-cleanup
```

## 8. Production order

1. Stop or maintain the backend.
2. Confirm the production database name.
3. Run dry-run.
4. Create an external backup.
5. Execute.
6. Run post-cleanup SQL checks.
7. Start the new backend for Strapi schema synchronization.
8. Start the frontend.
9. Create a test FeeSheet and FeeItem.

## 9. Rollback

Use the custom backup via `pg_restore` only after the backend is stopped and the production scope is confirmed:

```bash
pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname=<PRODUCTION_DATABASE_NAME> \
  /srv/cogi/backups/fee-cleanup/<BACKUP_FILE>.dump
```

No production cleanup or deployment was performed.
