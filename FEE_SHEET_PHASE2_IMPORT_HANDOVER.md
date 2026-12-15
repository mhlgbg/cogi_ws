# Fee Sheet Phase 2 Excel Import – Handover

## 1. Implemented files

Backend:

- [fee-sheet-import.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/services/fee-sheet-import.ts)
- [fee-sheet/controllers/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/controllers/fee-sheet.ts)
- [fee-sheet/routes/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/routes/fee-sheet.ts)

Frontend:

- [FeeSheetImportModal.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/components/FeeSheetImportModal.jsx)
- [feeSheetService.js](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/services/feeSheetService.js)
- [FeeSheetListPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetListPage.jsx)
- [FeeSheetDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetDetailPage.jsx)

## 2. API

- `POST /fee-sheets/import/inspect`
- `POST /fee-sheets/import/preview`
- `POST /fee-sheets/import/confirm`
- `POST /fee-sheets/:id/import/preview`
- `POST /fee-sheets/:id/import/confirm`

All routes require authenticated tenant context and `fee-sheet.manage`.

## 3. Import flow

1. Inspect workbook.
2. Select worksheet.
3. Select header row.
4. Map required and optional columns.
5. Preview UPSERT.
6. Confirm with a server preview token.
7. Execute in a transaction.

The preview token expires after 15 minutes and is consumed after confirm.

## 4. UPSERT key

The key is strictly `FeeSheet + Learner`.

- `FeeItem` existing for learner: update allowed fields.
- `FeeItem` absent: create.
- Learner absent from Excel: preserve existing FeeItem.
- Duplicate learner in Excel: mark the repeated row as error.
- Duplicate FeeItem for one learner in the same FeeSheet: block that row.

## 5. Excel rules

Supported fields:

- Learner code: required
- Learner full name: optional reference
- Quantity: required
- Unit price: required
- Percent discount: optional
- Direct discount: optional
- Custom item name: optional
- Note: optional

Rules:

- Learner code is handled as text and leading zeroes are preserved.
- Vietnamese thousands formatting such as `90.000` is parsed as `90000`.
- Formula cells without cached valid values are marked as errors.
- Blank optional fields preserve existing values during update.
- Explicit zero quantity/unit discount values are applied.
- Duplicate learner codes in the same file are errors.
- Missing Learners are errors.
- Existing Learners outside tenant are rejected.

## 6. Financial rules

Backend calculation remains:

```text
gross = quantity × unitPrice
percentDiscount = roundMoney(gross × discountPercent / 100)
amount = max(0, gross - percentDiscount - discountAmount)
```

If effective allocation total is greater than the new amount, preview marks the row as error.

Payment and PaymentAllocation records are not created, updated or deleted.

## 7. Preview summary

Preview includes:

- Total rows
- Create/update/skip/error counts
- Old and predicted total obligations
- Difference
- Per-row old/new values
- Paid amount
- Predicted remaining amount
- Name, warning and error details

Create import does not modify data before confirm.

## 8. LOCAL verification

Passed:

- frontend build;
- backend build;
- workbook multi-sheet inspection;
- create FeeSheet from Excel;
- quantity `0` stored as `0`;
- unit price `90000` stored as `90000`;
- custom item name and note stored;
- duplicate learner code marked error;
- existing FeeSheet re-import;
- second preview reported same rows as `SKIP`;
- no duplicate FeeItem after re-import;
- test records cleaned after smoke test.

One limitation:

- Browser visual acceptance of the modal is still pending an authenticated manual session.

## 9. Not implemented

- Bank statement import
- VietQR
- Automatic payment allocation
- Revenue sharing
- Teacher settlement
- Product Excel template download

No cleanup script was rerun.
No production deploy was performed.
