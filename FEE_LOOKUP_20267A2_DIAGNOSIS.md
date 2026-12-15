# Fee Lookup Diagnosis – Lớp Văn 7A2 / 20267A2

## 1. Kết quả xác minh thực tế

### Class

- Class ID: `93`
- Tên: `Văn 7A2`
- `class_code` trong database: `20267A2`
- Tenant: `cogi`
- `VAN7A2` không tồn tại trong trường `classCode` của class hiện tại.

Route đã đúng theo database:

`/t/cogi/fee-lookup/20267A2`

Route `VAN7A2` không khớp class code và cần được cấu hình dữ liệu nếu muốn dùng tên hiển thị đó làm mã tra cứu.

### Enrollment

Class 93 có 24 enrollment.

24 enrollment đều có `enrollment_status = NULL`.

API đã được điều chỉnh để coi enrollment có status `NULL` hoặc `active` là đang hoạt động.

Các enrollment `inactive` vẫn bị loại.

### FeeItem

Kiểm tra 24 Learner của class 93:

- Không tìm thấy FeeItem gắn trực tiếp với bất kỳ Learner G272 nào của lớp.
- FeeSheet 97 `HP Văn 8 tháng 11 năm 2026` chứa các learner code G372, không trùng cohort G272 của lớp 93.

Các FeeSheet cogi liên quan đến fee:

| FeeSheet | Status | Published | FeeItem |
|---|---|---|---:|
| 93 | draft | false | 8 |
| 95 | draft | false | 4 |
| 96 | draft | false | 31 |
| 97 | draft | false | 31 |

Tất cả FeeSheet hiện đều ở trạng thái draft và chưa công khai.

## 2. Nguyên nhân rỗng

Class 93 hiện không có FeeItem gắn Learner G272.

Ngoài ra public lookup chỉ lấy FeeItem khi:

- FeeItem thuộc Learner đang enrollment trong class;
- FeeSheet `isPubliclyPublished=true`;
- FeeSheet status khác `draft`;
- remaining amount > 0.

Do dữ liệu hiện không có overlap Learner G272–FeeItem và FeeSheet chưa công khai, public lookup trả danh sách rỗng dù đã sửa enrollment status compatibility.

## 3. Điều chỉnh code

Sửa public lookup:

- enrollment `NULL` hoặc `active` đều được tính là đang hoạt động;
- enrollment `inactive` bị loại;
- FeeItem không lọc theo class/môn/mã mặt hàng/nguồn/kỳ;
- chỉ lọc FeeSheet công khai và không phải draft;
- remaining lấy từ allocations hiệu lực.

## 4. Cách công bố FeeSheet

Người vận hành vào danh sách bảng phí:

- bật công tắc Công khai;
- không khóa cập nhật FeeSheet;
- FeeSheet draft vẫn không công khai.

Sau khi công bố, kiểm tra learner codes có thật sự thuộc FeeItem của learners trong class 93.

## 5. Kết quả test

Route `/t/cogi/fee-lookup/20267A2` trả:

- 200
- class name: Văn 7A2
- learner list: rỗng

Lý do rỗng trong dữ liệu thực:

- Không có FeeItem cho learner G272 của class 93;
- FeeSheet liên quan vẫn draft/unpublished.

Không thay đổi dữ liệu của chủ dự án.
Không chạy cleanup.
