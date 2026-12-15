# FeeItem Phase 1 UX Fix – Handover

## 1. Root cause

The create-route request was returning `401` before the FeeItem service could run.

The route used `auth:false`, while the custom FeeItem controller previously only trusted `ctx.state.user`. It did not fall back to JWT verification from the `Authorization: Bearer` header, unlike the working Learner and FeeSheet controllers.

The global frontend 401 interceptor then invoked session verification. In the observed path this led to `TenantRoute` redirecting to `/choose-tenant` even though the tenant had not been lost.

## 2. Backend fixes

Updated [fee-item/controllers/fee-item.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/controllers/fee-item.ts):

- added JWT fallback for custom auth routes;
- preserved tenant and blocked-user checks;
- validated quantity as a non-negative integer;
- validated unit price and direct discount as non-negative;
- validated percent discount in the range `0..100`;
- kept tenant and learner isolation checks;
- preserved duplicate prevention in the lifecycle.

Updated API behavior:

- create: `POST /fee-sheets/:id/fee-items`
- update: `PUT /fee-sheets/:id/fee-items/:feeItemId`
- delete: `DELETE /fee-sheets/:id/fee-items/:feeItemId`

## 3. Frontend fixes

Updated [FeeSheetDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetDetailPage.jsx):

- unified Learner search with code/name search;
- added tenant-scoped Learner result dropdown;
- displayed only Learner code and name after selection;
- removed the internal ID from operator-facing UI;
- removed leading-zero behavior for quantity;
- added thousand-separated money display;
- added live gross/discount/final amount preview;
- retained modal data after validation errors;
- added saving guard and ref lock to prevent repeated submissions;
- close modal and reload detail only after a successful create/update;
- added success and error alerts;
- moved FeeSheet summary and list into full-width layout;
- added payment status to the FeeItem table;
- added explicit status labels and period display.

## 4. Money rules

Frontend preview:

```text
gross = quantity × unitPrice
percentDiscount = roundMoney(gross × discountPercent / 100)
amount = max(0, gross − percentDiscount − discountAmount)
```

Both frontend and backend use two-decimal money rounding.

## 5. LOCAL API test

Authenticated smoke test used tenant `cogi`, Learner `GB9214 - Vũ Hương Giang`, and FeeSheet `93`.

Create:

- quantity: `6`
- unitPrice: `90000`
- percent: `0`
- direct discount: `0`
- gross and amount: `540000`
- HTTP status: `200`

Update:

- quantity: `7`
- unitPrice: `90000`
- percent: `10`
- direct discount: `5000`
- gross: `630000`
- amount: `562000`
- HTTP status: `200`

Delete:

- HTTP status: `200`
- database remaining count for test FeeItem: `0`

Additional checks:

- Learner search by code `GB9214`: `200`
- Learner search by name `Giang`: `200`
- percent `101`: `400`
- Learner outside tenant: `404`

No smoke record remained after delete.

## 6. Verification

Passed:

- frontend production build;
- backend Strapi build;
- authenticated FeeItem create;
- authenticated FeeItem update;
- authenticated FeeItem delete;
- Learner code search;
- Learner name search;
- validation rejection;
- cross-tenant Learner rejection.

Not manually verified in this turn:

- browser visual modal interaction using an authenticated browser session;
- repeated click while network request is in flight in an actual browser;
- payment-allocation delete/edit behavior.

## 7. Remaining issues

- Browser manual testing still requires an authenticated LOCAL session.
- Backend process and frontend dev process were stopped after smoke testing.
- Backend and frontend builds pass, but final visual acceptance should be performed in the authenticated browser.

## 8. Browser 426 diagnosis

The browser screenshot showed `Upgrade Required` and `426` for `/login` and Login module resources.

The application source did not contain an HTTP 426 handler or Upgrade Required response. LOCAL ports `5173` and `1339` had stale Node processes and repeated restarts collided on the same ports.

After stopping stale processes and starting a clean frontend/backend pair:

- `http://localhost:5173/login` returned and rendered the COGI login page;
- frontend module `src/pages/Login.jsx` returned HTTP 200;
- backend remained available on `http://localhost:1339`;
- the browser no longer showed `Upgrade Required`.

This was a LOCAL process/port issue, not a source-code redirect or FeeItem API issue.
