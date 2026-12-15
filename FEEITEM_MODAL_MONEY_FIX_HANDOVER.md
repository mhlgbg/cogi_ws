# FeeItem Modal and Money Fix – Handover

## Root causes

### Modal did not open

The memory helper functions were placed inside `emptyItem()`. `openCreate()` called `createFeeItemMemoryKey` and `readFeeItemMemory` at module scope, producing `ReferenceError` and preventing modal state from opening.

The fix moved all memory helpers into module scope and wrapped storage access safely.

### Unit price showed 90

The frontend parser removed all commas and dots. When it received `"90.000"` or formatted session data, JavaScript parsed it as `90` instead of `90000`.

The backend controller also removed commas only, leaving `"90.000"` to parse as `90`.

The database was not the primary root: the request payload and backend normalization had already reduced the value.

## Fixes

Updated [FeeSheetDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetDetailPage.jsx):

- memory helpers moved to module scope;
- invalid sessionStorage handled safely;
- learner state is never written to memory;
- create memory remains scoped to user, tenant and FeeSheet;
- add modal always calls `setVisible(true)`;
- learner search receives focus after opening;
- reset default preserves the selected learner;
- money parser distinguishes:
  - `90000`
  - `90.000`
  - decimal comma/dot forms

Updated [fee-item/controllers/fee-item.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/controllers/fee-item.ts):

- backend numeric parsing now handles Vietnamese thousands separators;
- `90.000` is normalized to `90000`;
- decimal comma/dot values are handled consistently;
- create/update payload values are rounded to money precision.

## LOCAL verification

Authenticated API smoke:

- create payload unit price `"90.000"` -> API `unitPrice: 90000`;
- database `unit_price: 90000.00`;
- create amount `540000`;
- update payload unit price `"90.000"` and direct discount `"5.000"` -> API unit price `90000`, discount `5000`;
- update amount `481000`;
- database update values matched API values.

The smoke records were deleted after verification.

Frontend build passed.

Backend build passed.

Frontend and backend remain active on:

- frontend `http://localhost:5173`
- backend `http://localhost:1339`

No cleanup script or database reset was used.
