# Class Learner Options Fix – Handover

## Root cause

The enrollment learner options API excluded Learners whose `learnerStatus` is `NULL`.

In the current database:

- 547 Learners have `learnerStatus = NULL`.
- 24 Learners in class 93 have `learnerStatus = NULL`.
- G272 learners belong to class 93 and are such Learners.

The previous default filter only matched `learnerStatus='active'`, so G272 Learners did not appear in “Chọn học viên có sẵn”.

## Fix

Backend:

- [class/controllers/class.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/class/controllers/class.ts)
- Default enrollment options now include:
  - LearnerStatus `active`
  - LearnerStatus `NULL`
- `includeInactive=1` still returns all Learners.

Frontend:

- [ClassDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/class-management/pages/ClassDetailPage.jsx)
- Fallback and search now load all tenant Learners instead of filtering by `status=active`.
- Existing UI preserves inactive filtering only through the current includeInactive control.

## Verification

- Backend build passed.
- Frontend build passed.
- Database confirmed 24 G272 Learners in class 93.
- Database confirmed their LearnerStatus is NULL.

## Restart required

- Backend restart required: the enrollment-options controller changed.
- Frontend restart: not strictly required because Vite hot reload may update; reload page if UI fallback is not shown.

Backend command for project owner:

```powershell
cd E:\Codes\cogi_ws\cogi-admin
npm.cmd run develop
```

Frontend command if needed:

```powershell
cd E:\Codes\cogi_ws\cogi-framework
npm.cmd run dev -- --host localhost
```
