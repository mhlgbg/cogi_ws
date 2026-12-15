# Fee Sheet Phase 2 – Excel Template and Mapping Handover

## 1. Implemented files

Backend:

- [fee-sheet-import.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/services/fee-sheet-import.ts)
- [fee-sheet/controllers/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/controllers/fee-sheet.ts)
- [fee-sheet/routes/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/routes/fee-sheet.ts)

Frontend:

- [FeeSheetImportModal.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/components/FeeSheetImportModal.jsx)
- [feeSheetService.js](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/services/feeSheetService.js)

## 2. Template download

The import modal now has two download buttons:

- Tải file mẫu trống
- Tải file mẫu có dữ liệu minh họa

Backend endpoint:

- `GET /fee-sheets/import/template?mode=empty`
- `GET /fee-sheets/import/template?mode=illustrated`

Both templates contain:

- Sheet `Bảng phí`
- Sheet `Hướng dẫn`
- Eight columns: Mã học sinh, Họ tên, Số lượng, Đơn giá, Giảm %, Giảm tiền, Tên mặt hàng, Ghi chú

The illustrated template contains two synthetic learner rows.

## 3. LOCAL template verification

Both downloads returned HTTP 200.

| Mode | File | Size | Header | Example rows |
|---|---|---:|---|---:|
| Empty | `fee-sheet-import-empty.xlsx` | 18491 bytes | 8 exact columns | 0 |
| Illustrated | `fee-sheet-import-example.xlsx` | 19067 bytes | 8 exact columns | 2 |

## 4. Mapping improvements

Inspection now supports:

- multiple worksheets;
- selectable worksheet;
- recommended header row;
- selectable header row;
- reading visible column headers;
- mapping adjustments in the modal;
- automatic field detection.

Aliases include:

- Mã HS / Mã học sinh / learner code
- Họ tên / Họ và tên
- Tổng buổi / Số lượng / Số buổi
- Đơn giá
- Giảm % / Giảm giá phần trăm
- Giảm tiền / Giảm giá bằng tiền
- Tên mặt hàng / Tên mặt hàng tùy chỉnh

Unmapped columns are ignored.

## 5. Validation

The modal prevents preview until:

- file is selected;
- worksheet is selected;
- required mapper fields are assigned;
- FeeSheet metadata name is supplied for create-from-Excel.

## 6. Builds

- Frontend build: passed.
- Backend build: passed.

No cleanup database script was rerun.
No production deployment was performed.
