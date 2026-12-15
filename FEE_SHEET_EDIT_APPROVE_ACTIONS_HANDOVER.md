# Fee Sheet Edit and Approve Actions – Handover

## Files changed

- [FeeSheetListPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetListPage.jsx)
- [FeeSheetDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetDetailPage.jsx)

## Actions added

### In FeeSheet list

- `Sửa Bảng báo phí`: opens the FeeSheet detail page.
- `Duyệt Bảng báo phí`: updates the FeeSheet to `approved` and `isPubliclyPublished=true`.

Already approved rows show `Đã duyệt` and disable the approve action.

### In FeeSheet detail

- `Sửa Bảng báo phí`: opens an edit modal for FeeSheet metadata.
- `Duyệt Bảng báo phí`: confirms, then sets status `approved` and public publication `true`.

## Public behavior

Approval makes the FeeSheet eligible for public fee lookup only while:

- `isPubliclyPublished=true`;
- FeeSheet status is not `draft`;
- FeeItems have remaining amounts.

The change does not auto-publish any other FeeSheet.

## Build result

Frontend build passed.

## Restart

- Backend restart: not required for frontend-only changes.
- Frontend restart: not required if Vite HMR is active. Reload the page if the new buttons do not appear.

No data was changed. No cleanup or production deployment was performed.
