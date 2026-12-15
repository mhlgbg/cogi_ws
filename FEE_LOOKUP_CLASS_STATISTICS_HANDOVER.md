# Public Fee Lookup Class Statistics – Handover

## Files changed

Backend:

- [fee-public/controllers/fee-public.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-public/controllers/fee-public.ts)

Frontend:

- [FeeLookupPublicPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeLookupPublicPage.jsx)

## Backend response

The class lookup now returns `statistics`:

- `totalLearners`
- `learnersInDebt`

Rules:

- totalLearners counts unique Learner IDs from the active/null enrollment scope used by public lookup;
- learnersInDebt counts learners whose public remaining debt is greater than zero;
- search filtering affects only the displayed learner list;
- statistics are independent of search keyword;
- no-fee and no-learner cases are returned as numeric zero values.

## Frontend

The class page shows the two cards immediately below the class name:

- Tổng số học sinh
- Học sinh còn phải đóng: `learnersInDebt / totalLearners`

Empty states:

- totalLearners 0: Lớp chưa có học sinh.
- totalLearners > 0 and learnersInDebt 0: Lớp có học sinh nhưng không có khoản phí cần thanh toán.
- API error is rendered as an error alert, not as no-debt content.

## LOCAL verification

Route `/t/cogi/fee-lookup/20267A2`:

- status 200;
- class name: Văn 7A2;
- totalLearners: 24;
- learnersInDebt: 0;
- learner list: empty.

This matches the database diagnosis: 24 enrollment rows with null/active scope and no public remaining debt for these learners.

Frontend and backend remain active on ports 5173 and 1339.
