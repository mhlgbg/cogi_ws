# Phase 1 – Clean Refactor Handoff

## 1. Kiến trúc cuối cùng

Kiến trúc runtime của Phase 1 sử dụng 4 entity nghiệp vụ:

- `FeeSheet`
- `FeeItem`
- `Learner`
- `Payment`
- `PaymentAllocation`

Quan hệ:

- `FeeSheet 1:N FeeItem`
- `FeeItem 1:N PaymentAllocation`
- `Payment 1:N PaymentAllocation`
- `FeeItem N:1 Learner`
- `Payment N:0..1 Learner`

Không còn `FeeSheetClass` trong source runtime.

## 2. Schema và quan hệ mới

### FeeSheet

Đã thêm metadata:

- `code`
- `itemCode`
- `itemName`
- `sourceCode`
- `period`

Đồng thời thêm quan hệ trực tiếp `feeItems`.

Schema: [fee-sheet/schema.json](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/content-types/fee-sheet/schema.json)

### FeeItem

Quan hệ trực tiếp với `feeSheet`.

Trường chính:

- `quantity`
- `unitPrice`
- `discountPercent`
- `discountAmount`
- `grossAmount`
- `amount`
- `feeItemPaymentStatus`

Đã loại bỏ `sessions` và không có writable `paidAmount`. Số đã thu được tính từ `PaymentAllocation` có trạng thái effective.

Logic giảm giá chính thức: gross − phần trăm − giảm tiền trực tiếp, cả hai đều không âm.

Schema: [fee-item/schema.json](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/content-types/fee-item/schema.json)

Lifecycle: [fee-item/lifecycles.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/content-types/fee-item/lifecycles.ts)

### Payment

`learner` không bắt buộc, hỗ trợ giao dịch chưa nhận diện.

Đã bổ sung:

- `code`
- `externalRef`
- `transferContent`
- `source`
- `processingStatus`

Lifecycle: [payment/lifecycles.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/payment/content-types/payment/lifecycles.ts)

### PaymentAllocation

Đã bổ sung:

- `allocatedAt`
- `allocatedBy`
- `status`

Lifecycle cập nhật trạng thái FeeItem từ tổng allocation effective và không duy trì paidAmount độc lập.

Lifecycle: [payment-allocation/lifecycles.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/payment-allocation/content-types/payment-allocation/lifecycles.ts)

## 3. File đã chỉnh sửa

Backend chính:

- [fee-sheet/schema.json](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/content-types/fee-sheet/schema.json)
- [fee-sheet/lifecycles.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/content-types/fee-sheet/lifecycles.ts)
- [fee-sheet/controllers/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/controllers/fee-sheet.ts)
- [fee-sheet/routes/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/routes/fee-sheet.ts)
- [fee-sheet/services/fee-sheet.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-sheet/services/fee-sheet.ts)
- [fee-item/schema.json](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/content-types/fee-item/schema.json)
- [fee-item/lifecycles.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/content-types/fee-item/lifecycles.ts)
- [fee-item/controllers/fee-item.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/controllers/fee-item.ts)
- [fee-item/routes/fee-item.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/fee-item/routes/fee-item.ts)
- [payment/schema.json](/E:/Codes/cogi_ws/cogi-admin/src/api/payment/content-types/payment/schema.json)
- [payment/lifecycles.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/payment/content-types/payment/lifecycles.ts)
- [payment/services/payment.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/payment/services/payment.ts)
- [payment/controllers/payment.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/payment/controllers/payment.ts)
- [payment-allocation/schema.json](/E:/Codes/cogi_ws/cogi-admin/src/api/payment-allocation/content-types/payment-allocation/schema.json)
- [payment-allocation/lifecycles.ts](/E:/Codes/cogi_ws/cogi-admin/src/api/payment-allocation/content-types/payment-allocation/lifecycles.ts)
- [class/schema.json](/E:/Codes/cogi_ws/cogi-admin/src/api/class/content-types/class/schema.json)

Frontend:

- [feeSheetManagementRoutes.js](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/routes/feeSheetManagementRoutes.js)
- [feeSheetManagementFeatures.js](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/config/feeSheetManagementFeatures.js)
- [feeSheetService.js](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/services/feeSheetService.js)
- [FeeSheetListPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetListPage.jsx)
- [FeeSheetDetailPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeSheetDetailPage.jsx)
- [FeeItemManagementPage.jsx](/E:/Codes/cogi_ws/cogi-framework/src/modules/fee-sheet-management/pages/FeeItemManagementPage.jsx)

## 4. Thành phần legacy đã loại bỏ

Đã xóa collection type, lifecycle, controller và route của `FeeSheetClass`.

Đã xóa các trang frontend:

- `FeeSheetClassDetailPage`
- `MyFeeSheetClassListPage`
- `MyFeeSheetClassDetailPage`

Đã loại route, feature permission và API:

- `/fee-sheet-classes/*`
- `/my-fee-sheet-classes/*`
- `/fee-sheets/:id/generate`

Đã loại SQL/join và logic generate theo lớp khỏi luồng runtime.

Các script migrate FeeSheet cũ vẫn nằm dưới thư mục scripts nhưng không còn được đăng ký trong package scripts hoặc luồng runtime mới.

## 5. Giao diện mới

Danh sách bảng phí mở thẳng chi tiết bảng phí.

Chi tiết bảng phí hiển thị:

- Thông tin chung
- Tổng số dòng phí
- Tổng phải thu
- Tổng đã thu
- Tổng còn phải thu
- Danh sách FeeItem
- Thêm, sửa, xóa dòng phí

Không còn màn hình trung gian theo lớp.

## 6. Tính toán tài chính

Backend là nguồn tính chính thức:

```text
grossAmount = quantity × unitPrice
amount = max(0, grossAmount - grossAmount × discountPercent / 100 - discountAmount)
paidAmount = tổng PaymentAllocation effective
remaining = max(0, amount - paidAmount)
```

Đã loại bỏ khả năng nhập paidAmount trực tiếp trong model FeeItem.

## 7. Kiểm thử

Đã chạy thành công:

- Frontend: `npm.cmd run build`
- Backend/Strapi: `npm.cmd run build`

Không chạy migration hoặc cleanup database.

## 8. Phạm vi dữ liệu cũ cần cleanup

Trạng thái database phát triển read-only:

| Tenant | FeeSheet | FeeItem | Payment | PaymentAllocation |
|---|---:|---:|---:|---:|
| `cogi` / tenant 1 | 89 | 4064 | 2044 | 3942 |
| `dhcd` / tenant 3 | 1 | 0 | 0 | 0 |
| `vtf` / tenant 7 | 1 | 0 | 0 | 0 |

Toàn hệ thống:

- 91 FeeSheet
- 222 FeeSheetClass
- 4064 FeeItem
- 2044 Payment
- 3942 PaymentAllocation

Chưa xác định được chính xác dữ liệu thuộc Vitamin Fun có nằm trong tenant `cogi` hay tenant `vtf`; snapshot phát triển cho thấy dữ liệu nghiệp vụ thu phí lớn nhất thuộc tenant `cogi`.

Do đó chưa xác định phạm vi an toàn để xóa.

## 9. Thứ tự cleanup production sau phê duyệt

1. Xác minh tenant Vitamin Fun bằng dữ liệu cấu hình, source code migration và dấu vết giao dịch.
2. Xác định danh sách FeeSheet/FeeItem/Payment/PaymentAllocation thuộc Vitamin Fun.
3. Sao lưu PostgreSQL đầy đủ và phần liên kết.
4. Kiểm tra không có tenant khác trong snapshot xóa.
5. Xác nhận Learner, User, Class, Enrollment, Tenant không nằm trong phạm vi xóa.
6. Xóa theo thứ tự con sang cha:
   - PaymentAllocation
   - Payment
   - FeeItem
   - FeeSheetClass cũ
   - FeeSheet
7. Kiểm tra orphan và số bản ghi trước/sau.
8. Khởi động lại Strapi để đồng bộ schema và xác nhận collection cũ không còn.

Không thực hiện production deploy hoặc cleanup trong Phase 1 hiện tại.

## 10. Rủi ro còn tồn tại

- Dữ liệu cũ có thể nằm trong tenant `cogi`, chưa có tiêu chí định danh đủ để tách ra chắc chắn.
- Schema mới chưa có backup/migration database hiện trường; cleanup chỉ chờ quyết định chủ dự án.
- Cần kiểm tra concurrency thật sự của PostgreSQL cho PaymentAllocation.
- Import Excel, sao kê và VietQR chưa thuộc Phase 1.
- Unique constraint cho bank external reference chưa được thêm trong import chưa triển khai.
