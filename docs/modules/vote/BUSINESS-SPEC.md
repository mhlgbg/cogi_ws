# COGI Vote — Business Spec (v2.0 baseline)

Ngày cập nhật: 25/12/2026

## Nguồn baseline

- Chuẩn nghiệp vụ: `docs/modules/vote/COGI-VOTE-BUSINESS-SPEC-v2.0.md`
- Prompt triển khai: `docs/modules/vote/COGI-VOTE-v2.0-COPILOT-PROMPT.md`

Tài liệu này là bản tóm tắt vận hành v2.0 để bám code thực thi hiện tại.

## Mục tiêu v2.0

- Mô hình thống nhất: `Campaign -> Category -> Option`.
- Rule bình chọn ở cấp **category**: `SINGLE | MULTIPLE | RANKED`.
- `completionPolicy` ở cấp campaign:
  - `ALL_REQUIRED`
  - `ALLOW_PARTIAL`
- Có bản nháp phiếu trên server (`vote_ballot_drafts`), một draft/người/campaign.
- Chỉ phiếu chính thức hợp lệ (theo `vote_ballot_validities.valid_ballot_id`) mới tính kết quả.

## Các quyết định kế thừa bắt buộc

Giữ đầy đủ D-01..D-19 từ baseline v1.2-R1:

- Invalidate có lý do + giữ lịch sử.
- Retry grant độc lập invalidation, consume 1 lần, hỗ trợ race revoke/submit.
- Khóa core config sau phiếu thành công đầu tiên (`core_config_locked_at`).
- Không Tenant Admin bypass phạm vi creator/co-manager.
- Công bố aggregate/identity-detail độc lập.
- Export theo quyền quản trị.
- Không xóa vật lý file ảnh option.

## Quy tắc mới v2.0

- Chiến dịch có nhiều hạng mục độc lập.
- Optional category được bỏ qua khi `ALLOW_PARTIAL`; category đã chọn dở phải hoàn tất hoặc bỏ hẳn.
- Mỗi hạng mục có `displayMode` độc lập: `TEXT_LIST | IMAGE_LIST | IMAGE_GRID` (mặc định `TEXT_LIST`).
- `displayMode` là cấu hình trình bày, không thay đổi rule nghiệp vụ bình chọn.
- Cấm nộp phiếu trống hoàn toàn.
- Draft lưu trên server, hỗ trợ tiếp tục đa thiết bị/tái đăng nhập.
- Draft không bao giờ được tính vào kết quả, thống kê, export.

## Use case kiểm thử bắt buộc

1. **Đăng ký YEP**: campaign 1 category SINGLE, 7 option.
2. **Bình chọn YEP nhiều hạng mục**: có required/optional + partial submit theo policy.

## Tài liệu chi tiết

Chi tiết đầy đủ acceptance/regression:

- `docs/modules/vote/COGI-VOTE-BUSINESS-SPEC-v2.0.md`

