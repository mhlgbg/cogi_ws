# COGI Vote — Business Specification v1.2-R1 (Restored Business Baseline)

- Ngày: 18/12/2026
- Trạng thái: Khôi phục nội dung nghiệp vụ đã phê duyệt D-01..D-19; chờ đối chiếu kỹ thuật, không cấp phép triển khai.
- Phạm vi: COGI Multi-tenant
- Nguồn: COGI-VOTE-BUSINESS-SPEC-v1.0-APPROVED.md trong Library và các quyết định bổ sung D-12..D-19 trong hội thoại. R1 sửa sai lệch Phase 3A, không đổi nghiệp vụ.

## 1. Mục tiêu và phạm vi

Xây dựng module bình chọn tổng quát, độc lập về nghiệp vụ, dùng chung cho nhiều tenant. Hỗ trợ quản trị cuộc bình chọn, đối tượng, người tham gia, gửi phiếu, tổng hợp, công bố kết quả và audit. Không xây dựng riêng cho một khách hàng.

## 2. Thuật ngữ

- Campaign: một cuộc bình chọn.
- Option: đối tượng được bình chọn, không nhất thiết là con người.
- Ballot: phiếu của một người tham gia.
- Ballot Item: lựa chọn, thứ hạng và điểm tương ứng nếu có.
- Manager: người có quyền quản trị cuộc bình chọn.
- Participant: thành viên đủ điều kiện tham gia.

## 3. Yêu cầu nghiệp vụ đã thống nhất

| Mã | Yêu cầu |
|---|---|
| BR-01 | Mỗi tenant có nhiều cuộc bình chọn; cách ly dữ liệu tenant. |
| BR-02 | Người tham gia phải có tài khoản và thuộc tenant tương ứng. |
| BR-03 | Lưu danh tính người gửi, nội dung phiếu và thời điểm gửi; ẩn danh là chính sách hiển thị, không phải xóa danh tính. |
| BR-04 | Hỗ trợ toàn bộ thành viên tenant hoặc danh sách chỉ định. |
| BR-05 | Quyền tạo Vote theo cơ chế quyền chức năng COGI; quản trị theo phạm vi từng cuộc bình chọn. |
| BR-06 | Người tạo và người được chỉ định có quyền quản trị trong phạm vi được cấp. |
| BR-07 | Hỗ trợ chọn một, chọn nhiều và xếp hạng. |
| BR-08 | Không chọn trùng một đối tượng trong cùng phiếu. |
| BR-09 | Điểm theo thứ hạng được cấu hình; không thay đổi trọng số theo thời điểm gửi phiếu. |
| BR-10 | Option có nội dung văn bản và tối đa một ảnh. |
| BR-11 | Nhận phiếu và công bố kết quả là hai trạng thái độc lập. |
| BR-12 | Không nhận phiếu mới khi đã đóng hoặc hết thời gian. |
| BR-13 | Người tham gia không tự sửa phiếu đã gửi; can thiệp đặc biệt thuộc quản trị. |
| BR-14 | Quản trị được sửa nội dung, ảnh và xóa lựa chọn kể cả khi đã có phiếu; phải cảnh báo ảnh hưởng và ghi lịch sử. |
| BR-15 | Tổng hợp theo số lượt chọn hoặc điểm xếp hạng tùy chế độ. |
| BR-16 | Công khai danh tính theo cấu hình; không để lộ danh tính trái chính sách. |
| BR-17 | Ghi nhận lịch sử can thiệp quản trị: người thực hiện, thời điểm, nội dung thay đổi. |

## 4. Trạng thái và vòng đời

Hai chiều độc lập: nhận phiếu (mở/đóng) và hiển thị kết quả (ẩn/hiện). Cả bốn tổ hợp đều hợp lệ. Việc bật/tắt kết quả không tự động thay đổi trạng thái nhận phiếu. Hết hạn phải chặn gửi tại backend, không chỉ ẩn nút frontend.

Đề xuất có giai đoạn nháp để cấu hình trước khi mở; hỗ trợ mở lại và lịch mở tự động theo D-04; chi tiết gia hạn cần làm rõ khi thiết kế.

## 5. Hình thức và tính kết quả

- Chọn một: đúng một lựa chọn hợp lệ; mỗi lựa chọn nhận một lượt.
- Chọn nhiều: các lựa chọn phân biệt; mỗi lựa chọn nhận một lượt; giới hạn số lượng theo D-06.
- Xếp hạng: mỗi đối tượng xuất hiện tối đa một lần; mỗi hạng chỉ có một đối tượng; điểm lấy từ cấu hình thứ hạng. Ví dụ 5–3–1 chỉ là minh họa, không phải mặc định đã chốt.
- Tổng điểm một đối tượng bằng tổng điểm các lượt xếp hạng hợp lệ. Quy tắc đồng điểm và xử lý lựa chọn bị xóa theo D-02, D-03.

## 6. Phân quyền

| Chủ thể | Phạm vi |
|---|---|
| Người có quyền tạo | Tạo campaign trong tenant |
| Người tạo / quản trị được chỉ định | Quản trị campaign thuộc phạm vi được cấp |
| Người tham gia đủ điều kiện | Gửi phiếu khi đang mở; xem kết quả theo chính sách |
| Thành viên không đủ điều kiện | Không gửi phiếu |
| Người thuộc tenant khác | Không truy cập dữ liệu trái phạm vi |

Quyền quản trị theo quan hệ creator/co-manager (D-12..D-14). Tenant Admin không có bypass hoặc global fallback. Quyền tạo dựa trên Feature Permission; quyền tham gia không yêu cầu quyền quản trị.

| Quyền | Creator | Co-manager active | Participant đủ điều kiện | Ngoài scope |
|---|---|---|---|---|
| Tạo campaign | Theo feature tạo | Theo feature tạo | Theo feature tạo | Theo feature tạo và membership |
| Vận hành campaign | Có | Có | Không | Không |
| Quản lý co-manager | Có | Không | Không | Không |
| Xem tổng hợp, danh tính, chi tiết, lịch sử, audit | Có, không phụ thuộc công bố | Có, không phụ thuộc công bố | Theo D-15, phiếu của mình; không xem audit quản trị | Không |
| Export quản trị | Có | Có | Không | Không |
| Gửi phiếu | Nếu đủ điều kiện tham gia | Nếu đủ điều kiện tham gia | Nếu đủ điều kiện tham gia | Không |

Tenant Admin áp dụng đúng các cột trên theo quan hệ thực tế. Quyền tạo campaign khác không cấp quyền truy cập campaign hiện tại.

### Ma trận công bố cho participant thường

| Tổng hợp | Danh tính + chi tiết | Dữ liệu được xem |
|---|---|---|
| OFF | OFF | Phiếu của chính mình |
| ON | OFF | Tổng hợp và phiếu của chính mình |
| OFF | ON | Danh tính + chi tiết phiếu công bố và phiếu của chính mình; cảnh báo quản trị về khả năng suy ra tổng hợp |
| ON | ON | Tổng hợp, danh tính + chi tiết phiếu công bố và phiếu của chính mình |

Không trả dữ liệu bị ẩn về client kể cả qua endpoint phụ, metadata hoặc lỗi. Audit/lịch sử can thiệp không mặc nhiên là dữ liệu công bố.

## 7. Luồng sử dụng

### UC-01 — Tạo và cấu hình
Người có quyền tạo nhập thông tin, hình thức, danh sách lựa chọn, phạm vi người tham gia, thời gian và chính sách kết quả. Kiểm tra cấu hình trước khi mở.

### UC-02 — Gửi phiếu
Xác thực người dùng, tenant, điều kiện tham gia, trạng thái nhận phiếu, tính hợp lệ của lựa chọn và quy tắc chống trùng. Đề xuất xác nhận trước khi gửi. Gửi thành công phải ghi nhận phiếu đầy đủ; gửi lỗi không để lại phiếu dở dang.

### UC-03 — Quản trị lựa chọn
Khi sửa hoặc xóa lựa chọn đã có phiếu, cảnh báo số phiếu bị ảnh hưởng, yêu cầu xác nhận và lưu audit. Tính lại kết quả theo D-02.

### UC-04 — Công bố
Quản trị bật/tắt hiển thị kết quả độc lập với nhận phiếu. Người xem chỉ nhận dữ liệu được phép theo cấu hình.

### UC-05 — Can thiệp phiếu
Chỉ quản trị được phép mới có thể thực hiện; vô hiệu hóa phiếu có lý do và cấp quyền gửi lại theo D-01; không sửa trực tiếp phiếu.

## 8. Các quyết định đã phê duyệt ngày 18/12/2026

| Mã | Vấn đề | Quy tắc bắt buộc |
|---|---|---|
| D-01 | Can thiệp phiếu | Vô hiệu hóa phiếu có lý do và cấp quyền gửi lại; không sửa trực tiếp nội dung phiếu thay người dùng; giữ lịch sử. |
| D-02 | Xóa lựa chọn đã có phiếu | Xóa logic; loại điểm/lượt của lựa chọn bị xóa khỏi kết quả hiện hành, giữ phiếu gốc và các lựa chọn khác; không tự dồn hạng. |
| D-03 | Đồng điểm | Đồng hạng, không tự đặt tiêu chí phụ; thứ tự hiển thị ổn định không đồng nghĩa phân hạng. |
| D-04 | Thời gian | Hỗ trợ mở thủ công và theo lịch; đóng thủ công hoặc hết hạn; mở lại cần xác nhận và audit. |
| D-05 | Công khai | Tách hiển thị kết quả tổng hợp và danh tính; mặc định ẩn cả hai đối với người tham gia. Làm rõ ai được xem phiếu chi tiết và ai được xem kết quả. |
| D-06 | Số lượng lựa chọn | Chọn một: đúng một. Chọn nhiều: min/max. Xếp hạng: chọn đủ số hạng cấu hình. |
| D-07 | Xuất dữ liệu | Excel kết quả tổng hợp và phiếu chi tiết theo quyền; tuân thủ chính sách danh tính. |
| D-08 | Số phiếu | Một phiếu hợp lệ trên mỗi người mỗi campaign; chống gửi trùng đồng thời. |
| D-09 | Sửa cấu hình sau khi có phiếu | Cho sửa nội dung/ảnh theo BR-14; khóa hình thức, trọng số, giới hạn lựa chọn sau phiếu đầu tiên để tránh thay đổi ý nghĩa phiếu. |
| D-10 | Thêm lựa chọn khi đang mở | Cho phép có cảnh báo rằng người đã gửi không tự bình chọn lại; audit. |
| D-11 | Thay đổi phạm vi người tham gia | Cho phép thêm người; khi loại người đã gửi, giữ phiếu cũ trừ khi quản trị vô hiệu hóa theo D-01. |
| D-12 | Tenant Admin | Tenant Admin là người dùng thông thường trong Vote; chỉ quản trị campaign do mình tạo hoặc được creator chỉ định làm co-manager. Feature permission không cấp quyền quản trị tất cả campaign. Không có Tenant Admin bypass/global fallback. |
| D-13 | Quyền xem của quản trị | Creator và co-manager được xem số người đã bình chọn, tổng hợp, danh tính, chi tiết, lịch sử phiếu, audit và export quản trị kể cả khi chưa công bố. Tenant Admin ngoài scope không có đặc quyền; participant chỉ xem phiếu của mình và dữ liệu công bố theo D-15. Người ngoài cả phạm vi quản trị lẫn tham gia không được truy cập dữ liệu. |
| D-14 | Quyền co-manager | Đầy đủ quyền vận hành: cấu hình hợp lệ, option, participant, mở/đóng/mở lại, công bố, invalidate, retry, xem kết quả/phiếu/audit/export. Không được chỉ định hoặc thu hồi co-manager; chỉ creator quản lý danh sách co-manager. |
| D-15 | Hiển thị kết quả | Hai cờ công bố tổng hợp và danh tính + chi tiết độc lập; cho phép cả bốn tổ hợp. Khi bật chi tiết nhưng tắt tổng hợp, cảnh báo quản trị rằng người xem có thể tự suy ra tổng hợp; không chặn lưu cấu hình. Quản trị vẫn xem được đầy đủ theo D-13. |
| D-16 | Excel export | Chỉ creator/co-manager được export quản trị đầy đủ, cả tổng hợp và chi tiết. Không yêu cầu watermark/masking trong v1. Kiểm tra quyền backend; Tenant Admin không có ngoại lệ. |
| D-17 | Vòng đời ảnh | Vote chỉ quản lý tham chiếu FileAsset. Khi thay/gỡ ảnh, cập nhật/gỡ tham chiếu; không tự động xóa file vật lý hoặc FileAsset; không tạo cleanup riêng cho Vote. Vòng đời file thuộc Storage Manager hiện có. |
| D-18 | Số lượng option | Không giới hạn cứng tổng số option ở cấp nghiệp vụ v1. Áp dụng phân trang, giới hạn kỹ thuật request/response, tối ưu truy vấn/render phù hợp, nêu căn cứ/cấu hình. Không âm thầm cắt option hợp lệ; không mất lựa chọn khi đổi trang/lọc. |
| D-19 | Thu hồi retry grant | Creator/co-manager được thu hồi grant chưa sử dụng, không khôi phục phiếu cũ. Grant đã sử dụng thành công không thể thu hồi; can thiệp phiếu mới theo D-01. Cấp/thu hồi/sử dụng grant đều có audit. Chỉ tiêu thụ thành công một lần; tiêu thụ grant và tạo phiếu mới trong cùng transaction. Xử lý race revoke/submit. |

Toàn bộ D-01 đến D-19 đã được người dùng phê duyệt. D-05 được cụ thể hóa bởi D-13/15; D-07 bởi D-16; D-01/08 bởi D-19. Các câu 'làm rõ' trong quyết định cũ phải đọc cùng quyết định bổ sung đã chốt. D-02 có thể làm phiếu không còn đủ số lựa chọn; giữ hiệu lực phần còn lại thay vì tự động hủy toàn bộ phiếu.

### Làm rõ các quy tắc đã thống nhất khi thiết kế

- Vô hiệu hóa phiếu không tự cấp retry grant; người từng gửi chỉ được gửi lại nếu có grant chưa dùng và vẫn đủ điều kiện nhận phiếu/tham gia.
- Khóa cấu hình cốt lõi sau lần gửi thành công đầu tiên, kể cả mọi phiếu sau đó bị vô hiệu hóa.
- Các cơ chế constraint, lock, revision và thông báo conflict là quyết định kỹ thuật, không thay thế mã D.
- Không xây dựng cleanup ảnh riêng cho Vote.

## 9. Yêu cầu chất lượng và an toàn

- Backend kiểm tra tenant, quyền và điều kiện nghiệp vụ ở mọi thao tác liên quan.
- Không dựa vào việc ẩn nút frontend để bảo vệ dữ liệu.
- Gửi phiếu nguyên tử; chống gửi trùng và kiểm tra cạnh tranh với thao tác đóng cuộc bình chọn theo chính sách được duyệt.
- Không rò rỉ danh tính qua API, xuất dữ liệu hoặc thông báo lỗi trái quyền.
- Kết quả có thể đối chiếu từ phiếu hợp lệ; không dùng bộ đếm frontend làm nguồn dữ liệu chuẩn.
- Audit các thao tác quản trị ảnh hưởng phiếu, lựa chọn và công bố.
- Không đặt ngưỡng tải hoặc SLA khi chưa có nhu cầu và số liệu thực tế.

## 10. Mô hình khái niệm (đề xuất, chưa phải schema)

VoteCampaign, VoteOption, VoteBallot, VoteBallotItem, VoteManager, VoteParticipant, VoteAuditLog. Khảo sát khả năng tái sử dụng Tenant, User, Membership, Feature Permission, Storage Manager/S3, Tenant Routing, Audit và thành phần Survey. Không mặc định tái sử dụng schema Survey hoặc tạo mới tất cả các bảng trên.

## 11. Tiêu chí nghiệm thu nghiệp vụ

| Mã | Kịch bản | Kết quả mong đợi |
|---|---|---|
| AC-01 | Người tenant A truy cập campaign tenant B trái quyền | Bị từ chối, không lộ dữ liệu (BR-01) |
| AC-02 | Người không thuộc danh sách chỉ định gửi phiếu | Bị từ chối (BR-04) |
| AC-03 | Người có quyền tạo nhưng không quản trị campaign khác | Không được sửa campaign đó (BR-05/06) |
| AC-04 | Chọn trùng option hoặc hạng không hợp lệ | Bị từ chối (BR-07/08) |
| AC-05 | Gửi khi đã hết hạn | Bị từ chối tại backend (BR-12) |
| AC-06 | Bật/tắt kết quả trong lúc đang nhận phiếu | Nhận phiếu không bị thay đổi (BR-11) |
| AC-07 | Người dùng tự sửa phiếu đã gửi | Bị từ chối (BR-13) |
| AC-08 | Quản trị sửa/xóa option đã có phiếu | Có cảnh báo và audit; tính điểm theo D-02 (BR-14/17) |
| AC-09 | Xếp hạng với điểm 5–3–1 và 2 lượt hạng 1, 1 lượt hạng 2 | Tổng 13 điểm (BR-09/15) |
| AC-10 | Xem kết quả khi danh tính bị ẩn | Không lộ danh tính trái chính sách (BR-03/16) |
| AC-11 | Hai yêu cầu gửi đồng thời của cùng người | Chỉ một phiếu hợp lệ theo D-08 |
| AC-12 | Gửi phiếu thất bại giữa chừng | Không lưu phiếu thiếu chi tiết |
| AC-13 | Quản trị vô hiệu hóa phiếu và cấp quyền gửi lại | Giữ lịch sử, loại phiếu cũ khỏi kết quả, chỉ nhận phiếu mới khi đủ điều kiện (D-01/08) |
| AC-14 | Xóa lựa chọn đã nhận điểm | Loại điểm lựa chọn đó, giữ điểm và hạng các lựa chọn khác (D-02) |
| AC-15 | Hai đối tượng bằng điểm | Đồng hạng (D-03) |
| AC-16 | Mở theo lịch, đóng hoặc mở lại thủ công | Đúng trạng thái; mở lại có xác nhận và audit (D-04) |
| AC-17 | Thay đổi chính sách hiển thị danh tính | Độc lập với hiển thị tổng hợp, không lộ dữ liệu trái quyền (D-05) |
| AC-18 | Gửi thiếu hoặc vượt số lựa chọn quy định | Bị từ chối (D-06) |
| AC-19 | Xuất Excel | Kết quả chính xác, dữ liệu đúng quyền và chính sách danh tính (D-07) |
| AC-20 | Đổi hình thức, trọng số hoặc giới hạn sau phiếu đầu tiên | Bị từ chối; vẫn sửa được nội dung và ảnh theo quy định (D-09) |
| AC-21 | Thêm lựa chọn khi đang mở | Có cảnh báo và audit, không tự cấp quyền gửi lại (D-10) |
| AC-22 | Loại người đã gửi phiếu khỏi phạm vi tham gia | Giữ phiếu hợp lệ trừ khi bị vô hiệu hóa riêng; chặn gửi mới nếu không đủ điều kiện (D-11) |
| AC-23 | Tenant Admin có feature quản trị nhưng không phải creator/co-manager gọi API quản trị | Bị từ chối (D-12) |
| AC-24 | Tenant Admin ngoài scope quản trị truy cập chi tiết chưa công bố | Bị từ chối, không lộ dữ liệu (D-12/13) |
| AC-25 | Creator xem chi tiết chưa công bố | Được phép trong campaign của mình (D-13) |
| AC-26 | Co-manager xem chi tiết chưa công bố | Được phép trong campaign được giao (D-13/14) |
| AC-27 | Participant thường xem phiếu người khác khi chưa công bố chi tiết | Bị từ chối, vẫn xem được phiếu của mình (D-13/15) |
| AC-28 | Co-manager chỉ định/thu hồi co-manager khác | Bị từ chối (D-14) |
| AC-29 | Endpoint phụ/export/audit bị gọi trái quyền | Không lộ dữ liệu quản trị hay danh tính trái chính sách (D-13/15/16) |
| AC-30 | Thử đủ bốn tổ hợp công bố khi đang mở và đã đóng | Participant chỉ nhận dữ liệu được công bố; quản trị vẫn xem đầy đủ; không đổi trạng thái nhận phiếu (D-15) |
| AC-31 | Bật chi tiết nhưng tắt tổng hợp | Có cảnh báo suy ra tổng hợp, vẫn lưu được; không trả trực tiếp tổng hợp bị ẩn (D-15) |
| AC-32 | Creator/co-manager export cả hai dạng; participant và Tenant Admin ngoài scope gọi trực tiếp API | Chỉ creator/co-manager export được, đúng tenant/campaign, đầy đủ dữ liệu quản trị; không bắt buộc watermark/masking (D-16) |
| AC-33 | Thay/gỡ ảnh option hoặc xóa logic option đã có phiếu | Cập nhật tham chiếu, giữ lịch sử, audit; Vote không xóa vật lý ảnh hoặc FileAsset (D-17/02) |
| AC-34 | Campaign nhiều option, phân trang/lọc khi bình chọn | Không có trần số option nghiệp vụ, không cắt dữ liệu hoặc mất lựa chọn hợp lệ; giới hạn kỹ thuật minh bạch (D-18) |
| AC-35 | Thu hồi grant chưa dùng/đã dùng; thử gửi lại sau thu hồi | Grant chưa dùng thu hồi được, không khôi phục phiếu cũ, không gửi lại; grant đã dùng không thu hồi được; audit đầy đủ (D-19) |
| AC-36 | Hai submit dùng cùng grant hoặc revoke và submit đồng thời; mô phỏng lỗi khi tạo ballot | Tối đa một lần tiêu thụ thành công; revoke thắng thì submit bị từ chối, submit thắng thì không revoke grant đã dùng; rollback không mất grant hoặc để phiếu dang dở (D-19/08) |

Ghi chú: AC-01..AC-22 lấy từ v1.0 đã phê duyệt; AC-23..AC-29 tái dựng từ catalog Phase 3A và quyết định D-12..D-14 (AC-27 làm rõ điều kiện chưa công bố). AC-30..AC-36 sửa so với Phase 3A lỗi để bao phủ đúng D-15..D-19. Giữ các test concurrency cũ như test kỹ thuật, gắn đúng BR/D/AC.

## 12. Ngoài phạm vi mặc định phiên bản đầu

Đề xuất chưa làm: bình chọn không tài khoản, bình chọn liên tenant, trọng số theo thời gian, thanh toán để bình chọn, nội dung lựa chọn đa phương tiện phức tạp. Mọi mở rộng cần phê duyệt riêng.

## 13. Cổng phê duyệt và quy trình SDD

1. Hoàn thành: người dùng đã duyệt D-01 đến D-19 và baseline nghiệp vụ.
2. Sử dụng bản v1.2-R1 khôi phục toàn văn thay bản Phase 3A sai lệch; kiểm tra nội dung/hash khi lưu tại docs/modules/vote/BUSINESS-SPEC.md.
3. Copilot khảo sát chỉ đọc: module, schema, quyền, routing, storage, audit, test hiện có. Không sửa code/database.
4. Sửa technical design và mapping BR/D/AC sang API, data model, UI và test; chưa phê duyệt Phase 3A.
5. Duyệt thiết kế rồi mới triển khai từng phần.
6. Kiểm thử, review, chuẩn bị rollback và phê duyệt triển khai production.

Tài liệu này chưa xác nhận khả năng tương thích với mã nguồn hiện tại và chưa phải giấy phép triển khai.

## 14. Changelog nghiệp vụ

- v1.0: BR-01..BR-17, D-01..D-11, AC-01..AC-22.
- v1.1: D-12..D-14, AC-23..AC-29.
- v1.2: D-15..D-19 về hiển thị, export, vòng đời ảnh, số lượng option và revoke retry.
- v1.2-R1: khôi phục toàn văn baseline; sửa AC-30..AC-36 cho đúng các quyết định đã phê duyệt. Không thay đổi quyết định nghiệp vụ. Technical Design cần sửa và review lại.

