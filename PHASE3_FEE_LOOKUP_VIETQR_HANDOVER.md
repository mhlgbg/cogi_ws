# Phase 3 – Public Fee Lookup and VietQR – Handover

## Implemented files

Backend:

- [fee-public/controllers/fee-public.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-public/controllers/fee-public.ts)
- [fee-public/routes/fee-public.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-public/routes/fee-public.ts)
- [class schema](/E:/Codes/cogi_ws/cogi-admin/src/api/class/content-types/class/schema.json)
- [class controller](/E:/Codes/cogi_ws/cogi-admin/src/api/class/controllers/class.ts)
- [fee-sheet schema](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/content-types/fee-sheet/schema.json)
- [fee-sheet lifecycle](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/content-types/fee-sheet/lifecycles.ts)
- [fee-sheet controller](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/controllers/fee-sheet.ts)

Frontend:

- [FeeLookupPublicPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeLookupPublicPage.jsx)
- [feeLookupPublicService.js](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/services/feeLookupPublicService.js)
- [publicAxios.js](/E:/Codes/cogi_ws/cogi-framework/src/api/publicAxios.js)
- [AppRouter.jsx](/E:/Codes/cogi_ws/cogi-framework/src/router/AppRouter.jsx)
- [ClassManagementPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/class-management/pages/ClassManagementPage.jsx)
- [ClassDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/class-management/pages/ClassDetailPage.jsx)
- [feeSheet list](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetListPage.jsx)

## Routes

- `/t/:tenantCode/fee-lookup/:classCode`
- `/t/:tenantCode/fee-lookup/:classCode/learner/:learnerCode`
- `/fee-lookup/:classCode`
- `/fee-lookup/:classCode/learner/:learnerCode`
- Custom domain root `/?classCode=8A2&accessToken=...`

Public API:

- `GET /api/fee-public/config`
- `GET /api/fee-public/classes/:classCode`
- `GET /api/fee-public/classes/:classCode/learners/:learnerCode`

## ClassCode

Classes now support optional `classCode`.

The public lookup resolves class by classCode inside the tenant; it does not accept an internal class ID.

ClassCode uniqueness is checked in the class create/update controller within the tenant.

## FeeSheet publication

FeeSheet has `isPubliclyPublished`.

Draft FeeSheets are never returned publicly.

The FeeSheet list includes a public toggle.

No existing FeeSheet is automatically published.

## Public lookup

The class endpoint:

- resolves active enrollment learners;
- aggregates remaining fee obligations across published FeeSheets;
- hides learners with zero remaining debt;
- supports client-side search;
- does not expose personal fields beyond learner code/full name.

The learner detail endpoint:

- verifies learner belongs to the active class enrollment;
- returns effective FeeItem names;
- aggregates allocations and remaining debt;
- rejects cross-class learner lookup.

## Payment and VietQR

The public detail uses the tenant default active `PaymentProfile`.

If bankCode/accountNumber are configured, the backend generates an EMV-style VietQR payload locally and returns PNG `data:image/png;base64,...`.

No Payment or PaymentAllocation is created.

No personal debt details are sent to an external QR service.

Transfer content uses `{learnerCode}` and `{fullName}` placeholders.

## Security

- Tenant resolved from `tenantCode` or tenant context.
- Optional access token supported from:
  - Tenant.settings.feeLookup.accessToken
  - TenantConfig key `fee_lookup` JSON `accessToken`
- Public responses use `Cache-Control: no-store, no-cache, must-revalidate`.
- Public frontend sets `meta name=robots` to `noindex,nofollow,noarchive`.

## LOCAL verification

Smoke test:

- class `PHASE3TEST` created and cleaned;
- learner `GB9214` remained in the database;
- class learner list returned HTTP 200;
- learner detail returned remaining debt `540000`;
- cross-class learner/unknown learner lookup returned HTTP 404;
- fake bank profile produced a QR PNG `data:image/png;base64,...`;
- fake class, fee sheet, fee item and profile were cleaned after test.

Frontend and backend builds passed.

Frontend: `http://localhost:5173`
Backend: `http://localhost:1339`

No cleanup script was rerun.
No production deployment was performed.
