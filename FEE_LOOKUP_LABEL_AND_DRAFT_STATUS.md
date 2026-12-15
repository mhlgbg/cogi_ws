# Fee Lookup Label and Draft Status Result

## UI changes

Updated [FeeLookupPublicPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeLookupPublicPage.jsx):

- Title: `Báo phí lớp <classCode>`
- Unit name shown below title
- Class name and class code shown below unit name
- Card label changed from `Học sinh còn phải đóng` to `Học sinh trong báo phí`
- Empty state changed to: `Chưa có học sinh nào trong báo phí cần thanh toán.`

## Live data result

For class 93 / route `/t/cogi/fee-lookup/20267A2`:

- 26 unique learners are enrolled.
- 2 G372 Learners now overlap FeeSheet 97:
  - G37201
  - G37242
- FeeSheet 97 is still `fee_sheet_status=draft`.
- Public lookup intentionally excludes draft FeeSheets.
- Both G372 Learners remain outside the public debt list until FeeSheet 97 is approved/open/closed according to the configured publication rule.

No FeeSheet publication or status was changed.

## Build result

Frontend build passed.

## Owner action

If the intended FeeSheet must be public, approve/set it to an eligible status and keep the public publication toggle enabled.
