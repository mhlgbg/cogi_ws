# FeeSheet Import Modal Reference Fix

## Root cause

The browser crash reported:

```text
ReferenceError: isSelectableRow is not defined
at FeeSheetImportModal
```

The selection helper functions had been placed inside `handleHeaderRowChange`, so they were unavailable while React rendered the Preview table.

## Fix

Moved these functions to component scope:

- `isSelectableRow`
- `toggleRowSelection`
- `selectQuickAction`
- `toggleVisibleRows`

Removed the nested copies and added state reset when file, worksheet, header row or mapping changes.

## Verification

- Frontend production build passed.
- Browser reload no longer reported `isSelectableRow` crash.
- Login page reload completed successfully.
- No database or source data was modified for this fix.
- Frontend and backend development servers were kept available.
