# FeeItem Create Memory – UX Handover

## File changed

- [FeeSheetDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetDetailPage.jsx)

No API, schema, import or calculation logic changed.

## Behavior

- successful creation stores:
  - custom item name
  - quantity
  - unit price
  - percent discount
  - direct discount
  - note
- the memory key includes user ID, tenant ID and FeeSheet ID;
- `learnerId`, learner code, learner name and search keyword are not stored;
- opening Add FeeItem clears Learner selection and loads remembered fee fields;
- create modal automatically focuses the learner search field;
- reset default removes only the current FeeSheet/user/tenant memory and restores fee fields;
- reset preserves the learner currently selected in the modal;
- invalid JSON/sessionStorage values fall back safely;
- edit modal does not read or update create memory;
- cancel and failed create do not update memory.

## Validation

- `npm.cmd run build` passed.
- no schema or API changes;
- no database record was created or modified;
- no cleanup/import script was rerun;
- no production deployment was performed.
