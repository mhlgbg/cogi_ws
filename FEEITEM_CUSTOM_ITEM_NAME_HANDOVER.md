# FeeItem Custom Item Name – Handover

## 1. Files changed

Backend:

- [fee-item/schema.json](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/content-types/fee-item/schema.json)
- [fee-item/lifecycles.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/content-types/fee-item/lifecycles.ts)
- [fee-item/controllers/fee-item.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/controllers/fee-item.ts)
- [fee-sheet/controllers/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/controllers/fee-sheet.ts)
- [generated types](/E:/Codes/cogi_ws/cogi-admin/types/generated/contentTypes.d.ts)

Frontend:

- [FeeSheetDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetDetailPage.jsx)
- [feeSheetService.js](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/services/feeSheetService.js)

## 2. Data model

FeeItem now has optional string field:

- `itemName`
- physical PostgreSQL column: `item_name`
- no backfill or migration from old data

Effective display name:

```text
trim(feeItem.itemName) || trim(feeSheet.itemName)
```

FeeSheet and FeeItem direct relation remains unchanged.

## 3. API behavior

Create/update normalize `itemName` with trim and store `null` for empty or whitespace-only values.

The FeeItem API returns:

- `itemName`: custom value or `null`
- `effectiveItemName`: custom value or the FeeSheet default

The FeeSheet detail API also returns `itemName` and `effectiveItemName` for every FeeItem.

## 4. Frontend behavior

The FeeItem modal now includes:

- Tên mặt hàng
- placeholder from the FeeSheet default
- guidance that blank uses the FeeSheet name

The FeeItem table now includes a Tên mặt hàng column after Họ tên.

Custom names are marked as `Tùy chỉnh`; fallback names use the FeeSheet name.

## 5. LOCAL test result

Verified:

- `fee_items.item_name` column exists after Strapi development synchronization.
- create with whitespace item name stores `null` and effective name is the FeeSheet default.
- create with custom item name trims leading/trailing whitespace.
- update changes a custom item name.
- clearing a custom item name stores `null` and effective name falls back to the FeeSheet name.
- changing the FeeSheet default is reflected by the non-custom FeeItem.
- custom FeeItem name remains independent.
- temporary smoke records were deleted.
- financial calculation fields and tenant isolation remained unchanged.

Observed smoke values:

- default effective name: `HP Hóa 8 tháng 11 năm 2026`
- custom name: `Học phí Toán tăng cường`
- updated custom name: `Học phí Toán nhóm 2`

## 6. Builds

- Frontend `npm.cmd run build`: passed.
- Backend `npm.cmd run build`: passed.

No cleanup script was rerun.
No production deployment was performed.
