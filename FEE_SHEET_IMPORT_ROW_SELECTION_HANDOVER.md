# Fee Sheet Import Row Selection – Handover

## Files changed

Frontend:

- [FeeSheetImportModal.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/components/FeeSheetImportModal.jsx)
- [feeSheetService.js](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/services/feeSheetService.js)

Backend:

- [fee-sheet-import.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/services/fee-sheet-import.ts)
- [fee-sheet/controllers/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/controllers/fee-sheet.ts)

## UI behavior

- Preview table has a checkbox column.
- Error rows and invalid rows are disabled.
- Table header checkbox selects/unselects valid visible rows.
- Default preview selection selects CREATE and UPDATE rows.
- SKIP rows are not selected by default.
- Quick actions:
  - Tất cả hợp lệ
  - Có thay đổi
  - Chỉ thêm mới
  - Chỉ cập nhật
  - Bỏ chọn tất cả
- Filters include:
  - Tất cả
  - Thêm mới
  - Cập nhật
  - Không thay đổi
  - Lỗi
  - Đã chọn
- Confirm is disabled if no valid row is selected.

## Confirm behavior

Confirm sends `selectedRowNumbers` with preview token.

Backend:

- requires at least one selected row;
- rejects selection of ERROR;
- imports only selected CREATE/UPDATE rows;
- ignores selected SKIP rows;
- rechecks tenant, snapshot, payment and allocation state;
- runs imports transactionally.

## LOCAL verification

Passed:

- frontend build;
- backend build;
- preview contains CREATE/CREATE;
- selecting row 2 confirms and creates only row 2;
- row 3 learner remains absent;
- confirming with empty selection returns HTTP 409.
- frontend remains active at `http://localhost:5173`;
- backend remains active at `http://localhost:1339`.

No cleanup script was rerun.
No production deployment was performed.
