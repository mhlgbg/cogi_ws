# COGI Vote Module — Acceptance Tests v1.1 (R1 Corrected Catalog)

- Status: PARTIAL RUN (Phase 4A-R1)
- Date: 18/12/2026
- Source of truth: [BUSINESS-SPEC.md](./BUSINESS-SPEC.md) v1.2-R1
- Design reference: [TECHNICAL-DESIGN.md](./TECHNICAL-DESIGN.md) v1.1 final-candidate

## 1. Quy ước

1. Tài liệu này định nghĩa test case thực thi; chưa ghi nhận kết quả chạy runtime.
2. Mỗi test có: preconditions, steps, expected result.
3. Mapping requirement mang tính ngữ nghĩa, không dựa vào dò chuỗi.

## 2. Test catalog chi tiết

| Test ID | Requirement links | Preconditions | Steps | Expected results | Status |
|---|---|---|---|---|---|
| VAT-001 | BR-01, AC-01 | Có campaign tenant B; user thuộc tenant A | Gọi API đọc campaign tenant B | 403; không lộ payload campaign/option/ballot | NOT RUN |
| VAT-002 | BR-04, AC-02 | Campaign chỉ định participant; user ngoài danh sách | Submit ballot | Bị từ chối do không đủ điều kiện participant | PASS (Phase 4A foundation) |
| VAT-003 | BR-05/06, AC-03 | User có feature tạo nhưng không phải manager campaign X | Gọi API sửa campaign X | Bị từ chối scope campaign | NOT RUN |
| VAT-004 | BR-07/08, AC-04 | Campaign vote type phù hợp | Submit ballot có option trùng hoặc rank trùng | Validation fail, không tạo ballot | NOT RUN |
| VAT-005 | BR-12, AC-05 | Campaign đã closed hoặc quá hạn | Submit ballot | Backend từ chối; không lưu dữ liệu dở dang | PASS (Phase 4A foundation, closed case) |
| VAT-006 | BR-11, AC-06 | Campaign đang OPEN | Manager bật/tắt publish flags, participant tiếp tục submit | Submit vẫn theo trạng thái nhận phiếu; publish không tự đóng/mở vote | NOT RUN |
| VAT-007 | BR-13, AC-07 | Participant có ballot đã gửi | Participant gọi API sửa ballot cũ | Bị từ chối; lịch sử ballot giữ nguyên | NOT RUN |
| VAT-008 | BR-14/17, AC-08 | Option đã có ballot references | Manager sửa/xóa logic option | Có cảnh báo ảnh hưởng, yêu cầu xác nhận, có audit | NOT RUN |
| VAT-009 | BR-09/15, AC-09 | Campaign ranked có trọng số cấu hình | Tạo 3 ballot theo ví dụ 5-3-1 | Tổng điểm tính đúng 13 cho kịch bản mẫu | NOT RUN |
| VAT-010 | BR-03/16, AC-10 | Identity publish OFF | Participant gọi API chi tiết | Không trả danh tính trái policy | NOT RUN |
| VAT-011 | D-08, AC-11 | Cùng user, cùng campaign | Bắn 2 submit đồng thời | Tối đa 1 phiếu hợp lệ hiện hành | PASS (Phase 4A foundation) |
| VAT-012 | AC-12 | Mô phỏng lỗi sau insert ballot trước commit | Submit ballot gây lỗi giữa transaction | Rollback; không còn ballot/item mồ côi | PASS (Phase 4A foundation) |
| VAT-013 | D-01/D-08, AC-13 | Có ballot hợp lệ; manager có quyền | Invalidate ballot, grant retry, participant submit lại | Phiếu cũ bị loại khỏi kết quả; phiếu mới hợp lệ nếu đủ điều kiện | PASS (Phase 4A foundation) |
| VAT-014 | D-02, AC-14 | Option đã được chấm điểm | Xóa logic option | Loại điểm option đó khỏi kết quả hiện hành; giữ phần còn lại | NOT RUN |
| VAT-015 | D-03, AC-15 | Có 2 option đồng điểm | Xem bảng xếp hạng | Đồng hạng; không áp tiêu chí phụ tự động | NOT RUN |
| VAT-016 | D-04, AC-16 | Campaign có start/end và quyền manager | Test mở thủ công, mở theo lịch, đóng thủ công, mở lại | Trạng thái chuyển đúng; có audit cho thao tác quản trị | NOT RUN |
| VAT-017 | D-05, AC-17 | Có dữ liệu ballots | Đổi flags publish theo từng tổ hợp | Dữ liệu trả về đúng policy và độc lập với trạng thái nhận phiếu | NOT RUN |
| VAT-018 | D-06, AC-18 | Cấu hình min/max/rankCount cụ thể | Submit thiếu hoặc vượt số chọn | Validation fail; không lưu ballot | NOT RUN |
| VAT-019 | D-07, AC-19 | Có dữ liệu kết quả | Export aggregate và detail bằng user phù hợp | File đúng dữ liệu và đúng quyền | NOT RUN |
| VAT-020 | D-09, AC-20 | Campaign đã có first successful ballot | Manager đổi voteType/rankConfig/min/max/rankCount | Bị từ chối; metadata cho phép sửa vẫn cập nhật được | NOT RUN |
| VAT-021 | D-10, AC-21 | Campaign OPEN, đã có người gửi | Manager thêm option | Cho phép; có cảnh báo và audit; không auto cấp retry | NOT RUN |
| VAT-022 | D-11, AC-22 | Participant đã có ballot hợp lệ | Manager remove participant khỏi scope | Giữ ballot cũ; user không submit mới được | NOT RUN |
| VAT-023 | D-12, AC-23 | Tenant Admin không phải creator/co-manager | Gọi API quản trị campaign | Bị từ chối, không bypass | NOT RUN |
| VAT-024 | D-12/13, AC-24 | Tenant Admin ngoài scope; campaign chưa publish detail | Gọi API đọc chi tiết/identity | Bị từ chối | NOT RUN |
| VAT-025 | D-13, AC-25 | Creator hợp lệ | Creator xem detail trước khi publish | Được phép xem đầy đủ dữ liệu quản trị | NOT RUN |
| VAT-026 | D-13/14, AC-26 | Co-manager active hợp lệ | Co-manager xem detail trước publish | Được phép xem đầy đủ dữ liệu quản trị | NOT RUN |
| VAT-027 | D-13/15, AC-27 | Participant A và B đều đủ điều kiện; detail chưa publish | A xem ballot của B | Bị từ chối; A vẫn xem ballot của chính mình | NOT RUN |
| VAT-028 | D-14, AC-28 | Co-manager active | Co-manager gọi assign/revoke co-manager khác | Bị từ chối; chỉ creator thực hiện được | PASS (Phase 4A foundation) |
| VAT-029 | D-13/15/16, AC-29 | User ngoài quyền thử endpoint phụ/export/audit | Gọi trực tiếp các endpoint nhạy cảm | Không lộ identity/dữ liệu quản trị qua payload/lỗi | NOT RUN |
| VAT-030 | D-15, AC-30 | Campaign có dữ liệu ballots | Test đủ 4 tổ hợp publish (OFF/OFF, ON/OFF, OFF/ON, ON/ON) khi OPEN và CLOSED | Participant nhận đúng dữ liệu theo ma trận; manager luôn xem đầy đủ | NOT RUN |
| VAT-031 | D-15, AC-31 | Campaign bật OFF/ON | Manager lưu cấu hình OFF aggregate + ON detail; participant gọi aggregate API | Có cảnh báo suy luận tổng hợp; vẫn lưu được; aggregate vẫn ẩn | NOT RUN |
| VAT-032 | D-16, AC-32 | Có creator/co-manager và tenant admin ngoài scope | Creator/co-manager export aggregate/detail; user ngoài scope thử export | Chỉ creator/co-manager thành công; ngoài scope bị từ chối | NOT RUN |
| VAT-033 | D-17/D-02, AC-33 | Option có ảnh và đã có ballot references | Manager thay ảnh, gỡ ảnh, xóa logic option | Chỉ cập nhật/gỡ reference; không xóa vật lý file hoặc FileAsset; có audit | NOT RUN |
| VAT-034 | D-18, AC-34 | Campaign có nhiều option vượt 1 trang | Participant chọn option ở trang 1, đổi trang/lọc rồi submit | Không mất lựa chọn hợp lệ; không cắt bớt option nghiệp vụ; pagination hoạt động | NOT RUN |
| VAT-035 | D-19, AC-35 | Có grant chưa dùng và grant đã dùng | Revoke grant chưa dùng; thử revoke grant đã dùng; user submit sau revoke | Grant chưa dùng thu hồi được; grant đã dùng không thu hồi; revoke không khôi phục ballot cũ | NOT RUN |
| VAT-036 | D-19/D-08, AC-36 | Có grant GRANTED; môi trường mô phỏng concurrent | (a) 2 submit dùng cùng grant; (b) revoke và submit đồng thời; (c) lỗi giữa tạo ballot và consume | Tối đa 1 consume thành công; kết quả revoke/submit nhất quán theo lock; rollback không để trạng thái nửa chừng | PASS (Phase 4A foundation) |
| VAT-037 | D-09 (clarification) | Có first successful ballot rồi tất cả ballot bị invalidate | Manager thử đổi core config | Vẫn bị khóa core config vì lock dựa trên first success lịch sử | NOT RUN |
| VAT-038 | D-17 | Có option dùng ảnh shared bởi module khác | Gỡ ảnh trong Vote | File vật lý và FileAsset không bị Vote xóa tự động | NOT RUN |
| VAT-039 | D-18 | Option list có filter + pagination | Người dùng chọn nhiều option ở nhiều trang và thay filter nhiều lần | Selections hợp lệ vẫn giữ trước khi submit/confirm | NOT RUN |
| VAT-040 | D-19 | User đã có ballot bị invalidated, hiện không có retry grant hợp lệ | Invalidate ballot nhưng không cấp grant, user submit lại | Bị từ chối cho đến khi grant hợp lệ được cấp | PASS (Phase 4A foundation) |

## 2.1 Phase 4A-R1 regression status

| Test ID | Requirement | Executed evidence | Status |
|---|---|---|---|
| R1-01 | Deadline after campaign lock | Unit gate implemented; PostgreSQL wait-after-lock scenario not run in verified disposable environment | NOT VERIFIED |
| R1-02 | Active membership for participant and manager | Integration test code added; disposable environment not verified | NOT VERIFIED |
| R1-03 | Authorization concurrency/lock ordering | Lock campaign-first implementation; real two-order concurrency not rerun | NOT VERIFIED |
| R1-04 | Retry grant prerequisite/lifecycle | Prerequisite implementation and test code added; real disposable execution not verified | NOT VERIFIED |
| R1-05 | Fail-closed migration and physical subject relationships | Migration definitions added; direct SQL physical verification in disposable environment not verified | NOT VERIFIED |
| R1-06 | Real restart compatibility | Not executed | NOT VERIFIED / BLOCKER |
| R1-07 | Disposable test database isolation | Disposable runner guard and cleanup added; Strapi content-releases bootstrap blocker in schema-only clone | NOT VERIFIED / BLOCKER |

## 2.2 Phase 4A-R1-V verification closure

| VER | Requirement | Executed evidence | Status |
|---|---|---|---|
| VER-01 | Disposable PostgreSQL isolation | Dedicated role/database provisioning implemented; clean/clone bootstrap attempts could not reach Vote test execution | FAIL/BLOCKER |
| VER-02 | Strapi bootstrap | Clean DB first SQL error is `20260414_001_add_tenant_to_article_category.js`: `relation "categories" does not exist`; schema-clone bootstrap also blocked by content-releases/internal migration metadata | FAIL/BLOCKER |
| VER-03 | Unit/integration/concurrency remediations | Unit tests 4/4 pass; 13 integration tests blocked before execution by Strapi bootstrap | PARTIAL |
| VER-04 | Physical schema SQL/negative tests | Migration and catalog code exists; direct disposable catalog proof not executed | NOT VERIFIED/BLOCKER |
| VER-05 | Real same-version restart | Not executed after bootstrap blocker | NOT VERIFIED/BLOCKER |
| VER-06 | Blue-Green old-version compatibility | No old-version artifact/environment; no production test | NOT VERIFIED — PRODUCTION RELEASE BLOCKER |

## 3. Mapping semantics SPEC → Test

## 3.1 BR mapping

| BR | Test IDs |
|---|---|
| BR-01 | VAT-001 |
| BR-02 | VAT-002 |
| BR-03 | VAT-010, VAT-029 |
| BR-04 | VAT-002 |
| BR-05 | VAT-003 |
| BR-06 | VAT-003, VAT-025, VAT-026 |
| BR-07 | VAT-004 |
| BR-08 | VAT-004, VAT-011 |
| BR-09 | VAT-009 |
| BR-10 | VAT-033, VAT-038 |
| BR-11 | VAT-006, VAT-017, VAT-030 |
| BR-12 | VAT-005 |
| BR-13 | VAT-007 |
| BR-14 | VAT-008, VAT-014 |
| BR-15 | VAT-009, VAT-030 |
| BR-16 | VAT-010, VAT-029 |
| BR-17 | VAT-008, VAT-016, VAT-033, VAT-035 |

## 3.2 D mapping

| D | Test IDs |
|---|---|
| D-01 | VAT-013, VAT-040 |
| D-02 | VAT-014, VAT-033 |
| D-03 | VAT-015 |
| D-04 | VAT-016 |
| D-05 | VAT-017, VAT-030 |
| D-06 | VAT-018 |
| D-07 | VAT-019 |
| D-08 | VAT-011, VAT-036 |
| D-09 | VAT-020, VAT-037 |
| D-10 | VAT-021 |
| D-11 | VAT-022 |
| D-12 | VAT-023, VAT-024 |
| D-13 | VAT-024, VAT-025, VAT-026, VAT-027, VAT-029 |
| D-14 | VAT-026, VAT-028 |
| D-15 | VAT-030, VAT-031 |
| D-16 | VAT-032 |
| D-17 | VAT-033, VAT-038 |
| D-18 | VAT-034, VAT-039 |
| D-19 | VAT-035, VAT-036 |

## 3.3 AC mapping

| AC | Test IDs |
|---|---|
| AC-01 | VAT-001 |
| AC-02 | VAT-002 |
| AC-03 | VAT-003 |
| AC-04 | VAT-004 |
| AC-05 | VAT-005 |
| AC-06 | VAT-006 |
| AC-07 | VAT-007 |
| AC-08 | VAT-008 |
| AC-09 | VAT-009 |
| AC-10 | VAT-010 |
| AC-11 | VAT-011 |
| AC-12 | VAT-012 |
| AC-13 | VAT-013 |
| AC-14 | VAT-014 |
| AC-15 | VAT-015 |
| AC-16 | VAT-016 |
| AC-17 | VAT-017 |
| AC-18 | VAT-018 |
| AC-19 | VAT-019 |
| AC-20 | VAT-020 |
| AC-21 | VAT-021 |
| AC-22 | VAT-022 |
| AC-23 | VAT-023 |
| AC-24 | VAT-024 |
| AC-25 | VAT-025 |
| AC-26 | VAT-026 |
| AC-27 | VAT-027 |
| AC-28 | VAT-028 |
| AC-29 | VAT-029 |
| AC-30 | VAT-030 |
| AC-31 | VAT-031 |
| AC-32 | VAT-032 |
| AC-33 | VAT-033 |
| AC-34 | VAT-034 |
| AC-35 | VAT-035 |
| AC-36 | VAT-036 |

## 4. NOT VERIFIED và BLOCKER

### NOT VERIFIED

1. Chưa chạy toàn bộ catalog VAT-001..VAT-040 (mới chạy subset Foundation).
2. Contention/performance dưới tải cao chưa benchmark định lượng.
3. Hành vi backend version cũ chạy lại với schema Vote mới trong kịch bản Blue-Green thực tế chưa được chứng minh đầy đủ.

### BLOCKER

- INFRA-TEST-01 disposable PostgreSQL environment remains pending and is a verification blocker, not a PASS.
