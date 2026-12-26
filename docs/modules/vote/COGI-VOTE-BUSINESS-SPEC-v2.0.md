# COGI Vote — Đặc tả nghiệp vụ v2.0

**Ngày:** 25/12/2026  
**Phạm vi:** COGI Multi-tenant Framework — Strapi v5, PostgreSQL, React  
**Trạng thái:** Baseline nghiệp vụ triển khai v2.0 theo các quyết định ngày 25/12/2026.  
**Đặt trong repository:** `docs/modules/vote/BUSINESS-SPEC.md` (cập nhật bản đang có).  
**Nguồn:** COGI-VOTE-BUSINESS-SPEC-v1.2-R1.md (18/12/2026), báo cáo rà soát của Copilot và các quyết định nâng cấp ngày 25/12/2026.

## 1. Mục tiêu và phạm vi

Nâng cấp module Vote tổng quát, độc lập, dùng chung cho nhiều tenant. Mỗi chiến dịch có một hoặc nhiều hạng mục bình chọn độc lập; người tham gia có thể lưu nháp trên server, tiếp tục ở lần truy cập hoặc thiết bị khác và nộp một phiếu chung. Chỉ phiếu nộp thành công, đang có hiệu lực mới được tính kết quả.

Hai trường hợp sử dụng ưu tiên (không hard-code tên chiến dịch hoặc giải thưởng):
1. Đăng ký tham dự YEP: một chiến dịch, một hạng mục SINGLE, một tài khoản đăng ký một lần.
2. Bình chọn giải thưởng YEP: một chiến dịch, nhiều hạng mục, mỗi hạng mục có quy tắc riêng; có thể cho phép nộp thiếu hạng mục không bắt buộc.

Không xây dựng một module sự kiện riêng. Không bổ sung quota, thanh toán, form liên hệ, chat, anonymous voting, bình chọn liên tenant hay tính năng ngoài phạm vi.

## 2. Chính sách nâng cấp đã chốt

- Dùng một kiến trúc đích thống nhất. Chiến dịch đơn giản là chiến dịch có đúng một hạng mục, không phát triển hai mô hình cũ/mới song song.
- Dữ liệu Vote trước v2.0 là dữ liệu thử nghiệm, được phép bỏ toàn bộ; không cần lưu giữ, chuyển đổi, phục hồi hoặc sao lưu riêng dữ liệu Vote cũ.
- Được phép đổi schema và API Vote, miễn backend, frontend và tài liệu được cập nhật đồng bộ. Không cần backward compatibility với API Vote v1.
- Tận dụng phần triển khai hiện có phù hợp; không viết lại các phần tốt chỉ vì nâng phiên bản.
- Chỉ thay đổi các bảng/dữ liệu, cấu hình quyền, chức năng và mã nguồn thuộc Vote khi cần. Không xóa hoặc thay đổi dữ liệu tenant, user, membership, FileAsset/Storage Manager, quyền chung và các module khác.
- Nếu reset dữ liệu Vote toàn bộ tenant, dùng migration phiên bản hóa chạy một lần, xác định chính xác danh sách bảng/quan hệ thuộc riêng Vote và thứ tự FK. Không reset database/schema toàn hệ thống, không TRUNCATE CASCADE/DROP CASCADE mù quáng, không chạy reset ở mỗi lần khởi động. Không xóa file vật lý. Rà soát phụ thuộc trước khi sửa.
- Quy trình cập nhật production và sao lưu toàn hệ thống hiện có tiếp tục được sử dụng; không yêu cầu thêm bản backup Vote riêng. Thực hiện và kiểm thử trong môi trường phát triển/test trước, không tự chạy reset hoặc triển khai production trong phiên triển khai code.
- Không đặt thêm cổng phê duyệt giữa các tiểu phần của lần nâng cấp này; hoàn thành đồng bộ ở dev/test, báo cáo và chuẩn bị release theo quy trình có sẵn.

## 3. Mô hình nghiệp vụ

Các tên entity/field dưới đây là hợp đồng khái niệm; kỹ thuật vật lý dùng convention repository (tên DB snake_case, kiểu khóa/UID, tenant scoping). Không tạo thêm mô hình trùng với bảng/service hiện có nếu tái sử dụng được.

| Entity | Vai trò và quan hệ |
|---|---|
| VoteCampaign | Chiến dịch thuộc một tenant; thông tin, trạng thái, phạm vi tham gia, lịch, quyền công bố, completionPolicy và coreConfigLockedAt. Có nhiều VoteCategory. |
| VoteCategory | Hạng mục thuộc đúng một campaign; title, description, sortOrder, voteType, minSelections, maxSelections, rankCount, rankWeights (nếu RANKED), isRequired. |
| VoteOption | Phương án thuộc đúng một category trong campaign; văn bản, ảnh tùy chọn, sortOrder, trạng thái xóa logic; không nhất thiết là một người. |
| VoteBallotDraft | Bản nháp server; khóa duy nhất tenant + campaign + voter; selections theo từng category, revision, updatedAt và phiên bản cấu hình đã đọc/lưu. Có thể lưu payload JSON có kiểm tra cấu trúc; không bắt buộc mô hình item riêng. |
| VoteBallot | Phiếu chính thức bất biến về nội dung sau submit; định danh người gửi từ user xác thực, tenant, campaign, submittedAt, trạng thái hiệu lực, metadata audit. |
| VoteBallotItem | Chi tiết lựa chọn/hạng/điểm, liên kết ballot, category, option; bảo toàn tham chiếu lịch sử khi option bị xóa logic. |
| VoteBallotValidity | Nguồn chuẩn xác định phiếu hiện hành duy nhất của mỗi người trong campaign; tái sử dụng cơ chế validity pointer hiện tại. |
| VoteRetryGrant | Quyền đặc biệt bầu lại; tái sử dụng cơ chế hiện có, chống sử dụng lặp và revoke/submit race. |
| VoteManager, VoteParticipant, VoteAuditLog | Giữ mô hình quản trị, phạm vi tham gia và audit hiện có. |

- Quan hệ: Campaign 1—N Category 1—N Option; Campaign 1—N Ballot 1—N BallotItem; mỗi Item thuộc một Category và Option đúng category; Draft tối đa một bản đang hoạt động/người/campaign.
- Tất cả các quan hệ phải đồng nhất tenant và campaign, do server kiểm tra, không tin ID do client gửi. Bảo đảm unique, FK và index phù hợp với truy vấn. Khuyến nghị index category theo campaign + thứ tự, option theo category + thứ tự, draft/validity theo campaign + voter, item theo ballot/category/option.
- Rule bình chọn chuyển từ cấp campaign xuống category; không còn giữ hai nguồn rule cùng lúc. Campaign chỉ giữ chính sách dùng chung. Có đúng một mô hình aggregate và submit nhiều category, kể cả khi chỉ có một category.
- Không dùng Strapi Draft & Publish hay trạng thái DRAFT của Campaign để biểu diễn bản nháp cá nhân.

## 4. Cấu hình chiến dịch và hạng mục

### 4.1. Chính sách hoàn thành phiếu

| completionPolicy | Hành vi khi nộp chính thức |
|---|---|
| ALL_REQUIRED (mặc định) | Tất cả hạng mục đang tham gia bình chọn phải được hoàn thành hợp lệ; bỏ qua giá trị isRequired khi áp dụng chế độ này. |
| ALLOW_PARTIAL | Người dùng phải hoàn thành các hạng mục isRequired=true, có thể bỏ qua các hạng mục isRequired=false. |

Quy ước:
- Mặc định hạng mục mới isRequired=true; quản trị viên chủ động bỏ bắt buộc khi dùng ALLOW_PARTIAL. UI làm rõ cờ này chỉ quyết định khi ALLOW_PARTIAL.
- Bỏ qua = không có lựa chọn trong hạng mục (không phải chọn một option giả “Không bình chọn”).
- Hạng mục không bắt buộc nhưng đã có lựa chọn thì phải đáp ứng đầy đủ rule của chính hạng mục đó khi submit. Ví dụ MULTIPLE min=2, đã chọn 1 thì phải chọn thêm hoặc bỏ hết; RANKED rankCount=3, đã xếp 2 thì phải hoàn tất hoặc bỏ hẳn.
- Không cho nộp phiếu hoàn toàn trống, kể cả mọi hạng mục đều không bắt buộc.
- Campaign phải có ít nhất một hạng mục hợp lệ và phương án đủ cho cấu hình mỗi hạng mục trước khi mở; không cho mở cấu hình vô nghiệm.

### 4.2. Hình thức bình chọn trên từng category

| voteType | Quy tắc submit | Kết quả |
|---|---|---|
| SINGLE | Đúng 1 option nếu hạng mục được trả lời; min/max hiệu dụng = 1. | Mỗi option được chọn nhận 1 lượt. |
| MULTIPLE | Số option phân biệt trong khoảng minSelections..maxSelections; min >= 1, max >= min; giới hạn theo cấu hình. | Mỗi option được chọn nhận 1 lượt. |
| RANKED | Đúng rankCount option khác nhau, mỗi hạng 1..rankCount xuất hiện đúng một lần; điểm theo rankWeights hợp lệ đã cấu hình. | Tổng điểm từng option từ các lượt xếp hạng hợp lệ. |

Không chọn trùng option/hạng; không dùng option đã xóa logic hoặc của hạng mục khác. Rank weights do quản trị cấu hình theo baseline, không mặc định trọng số 5–3–1. Điểm chỉ tính từ cấu hình server, không nhận điểm do client cung cấp.

### 4.3. Vòng đời và khóa cấu hình

- Campaign có trạng thái DRAFT (cấu hình trước mở) và hành vi mở/đóng/mở lại theo lịch, thời gian và quy tắc hiện tại. Hết hạn phải chặn ở backend; công bố kết quả độc lập với nhận phiếu.
- Chỉ phiếu chính thức đầu tiên nộp thành công mới kích hoạt coreConfigLockedAt; lưu nháp không khóa cấu hình. Khóa bền vững kể cả sau khi mọi phiếu bị vô hiệu hóa.
- Sau khóa: không thêm/xóa hạng mục, không đổi completionPolicy, isRequired, voteType, min/max, rankCount/weights hoặc chuyển option giữa các hạng mục. Cho sửa tên/mô tả, ảnh, thứ tự hiển thị mà không đổi ý nghĩa rule. Tiếp tục cho thêm option, sửa nội dung/ảnh, xóa logic option theo D-02/D-09/D-10; cảnh báo ảnh hưởng, audit, không tự cấp quyền bầu lại.
- Trước khóa: quản trị có thể đổi hạng mục/rule/option hợp lệ; ghi nhận phiên bản cấu hình. Draft không tự biến thành phiếu; khi nội dung cấu hình liên quan lựa chọn/rule thay đổi phải xác minh lại, cảnh báo và yêu cầu người tham gia rà soát trước submit. Có thể tiếp tục giữ các lựa chọn còn hợp lệ; không âm thầm chọn thay hoặc nộp thay.
- Nếu xóa option sau khóa làm một phiếu chính thức không đủ min hoặc đủ hạng, giữ hiệu lực phần còn lại, không tự hủy phiếu/cập nhật hạng. Nếu cấu hình đang mở khiến người chưa nộp không thể đáp ứng số lượng bắt buộc, UI quản trị cảnh báo; người tham gia không được nộp sai rule. Quản trị xử lý bằng thêm option phù hợp, mở lại theo quy định hoặc đóng campaign.

## 5. Bản nháp và nộp phiếu

### 5.1. Tách rõ hai khái niệm

- Campaign DRAFT: chiến dịch đang soạn, participant không được truy cập như chiến dịch đang nhận phiếu.
- Ballot draft: dữ liệu chưa nộp của một participant đủ điều kiện; lưu trên server trong VoteBallotDraft, tách bảng phiếu chính thức và validity.
- Ballot chính thức: chỉ tạo từ submit thành công; số liệu truy vấn từ validity pointer và phiếu ACTIVE. Không được tạo bản ghi chính thức bởi autosave.

Trạng thái giao diện của người tham gia:
1. Chưa bình chọn: chưa nộp và chưa có bản nháp.
2. Chưa nộp phiếu / đang lưu nháp: có bản nháp hoặc thay đổi đang chờ lưu.
3. Đã nộp phiếu: có phiếu chính thức đang có hiệu lực; chỉ xem.
4. Phiếu đã vô hiệu hóa: không tính kết quả, không được tự nộp lại.
5. Được cấp quyền bình chọn lại: có grant chưa dùng, còn đủ điều kiện, được tạo/lưu nháp mới và nộp lại; khi thành công cập nhật hiệu lực phiếu mới.

### 5.2. Lưu nháp trên server

- Người dùng có tài khoản; định danh từ authenticated user và membership đúng tenant/campaign. Không nhận voterId để chọn người nộp từ body.
- Khi lựa chọn thay đổi, frontend tự lưu (debounce hoặc tuần tự hóa hợp lý), không yêu cầu người dùng nhớ bấm Lưu. Có thể thêm “Lưu và quay lại” nếu hữu ích; không thay thế autosave.
- API đọc/ghi bản nháp của chính người dùng. Mỗi lần ghi trả revision mới, updatedAt từ server, phiên bản cấu hình. Tránh ghi đè giữa hai tab/thiết bị bằng optimistic concurrency (expectedRevision); khi xung đột, tải/cho người dùng rà soát bản mới, không tự ghi đè. Xử lý cả race tạo draft lần đầu.
- Khi mở lại trang, đăng xuất rồi đăng nhập, hoặc đổi thiết bị, tải draft từ server (không dùng localStorage/sessionStorage/IndexedDB làm nguồn chuẩn). Draft đã được server xác nhận mới được coi là lưu xong; thay đổi chưa được xác nhận cần cảnh báo nếu rời trang.
- Draft cho phép trống, bỏ hạng mục bắt buộc, chưa đủ min hoặc chưa đủ số hạng; không bắt buộc hoàn thành trước khi lưu. Vẫn kiểm tra quyền, tenant/campaign/category/option, kiểu dữ liệu, option/hạng không trùng, rank trong phạm vi, số lượng không vượt max. Không cho draft chứa ID trái scope hay option không hợp lệ. Cấu hình thay đổi: phản hồi danh sách lựa chọn cần xử lý; giữ bản cũ cho tới khi người dùng rà soát/cập nhật an toàn, không âm thầm thay lựa chọn.
- Sau khi campaign đóng/hết hạn: không nhận autosave mới hoặc submit. Draft còn lại không tự nộp; nếu còn quyền xem có thể xem ở chế độ chỉ đọc, tiếp tục khi được mở lại và còn đủ điều kiện. Nếu bị loại khỏi phạm vi tham gia hoặc grant bị thu hồi: chặn lưu/nộp; không tự phục hồi hiệu lực cũ.
- Draft là dữ liệu cá nhân; participant chỉ đọc draft của mình, không công bố hoặc export lựa chọn nháp cho người khác/quản trị. Không cần thống kê tiến độ bản nháp trong v2.0.
- Không có tác vụ tự nộp. Không tính draft vào phiếu hợp lệ, người đã bình chọn, tỷ lệ tham gia, điểm/lượt lựa chọn, báo cáo hay xuất Excel phiếu chính thức.

### 5.3. Nộp chính thức

1. Participant hoàn thành phần cần thiết, nhấn “Nộp phiếu bình chọn”. UI xác nhận, nếu còn hạng mục bỏ qua thì liệt kê rõ; nêu rằng chỉ phiếu được server xác nhận mới hợp lệ và không thể tự sửa.
2. Chờ hết các request autosave đang chạy và lưu thành công thay đổi cuối cùng; nếu lỗi, không nộp bản cũ. Gửi submit với revision draft đã xác nhận và phiên bản cấu hình hiện tại. Submit phải dùng chính dữ liệu nháp revision đó trên server, không tin dữ liệu khác không khớp bản hiển thị.
3. Trong transaction: kiểm tra authenticated user, tenant, quyền tham gia, trạng thái và giờ server, validity, grant nếu cần, revision và cấu hình; validate từng hạng mục theo §4; chống đua submit/close, submit/revoke, submit/save, submit/submit. Nếu cấu hình/revision thay đổi, trả conflict và yêu cầu rà soát lại, không nộp âm thầm.
4. Tạo VoteBallot và toàn bộ VoteBallotItem, cập nhật validity pointer, khóa cấu hình nếu là lần nộp thành công đầu tiên, consume grant nếu có, ghi audit, xóa draft đang hoạt động đã dùng. Tất cả cùng transaction: thất bại thì rollback, giữ draft và grant chưa dùng, không có phiếu dang dở.
5. Ngăn gửi trùng (constraint/lock hiện có + transaction; có thể dùng request idempotency ID để nhận biết retry). Retry do timeout không tạo phiếu thứ hai; đọc lại trạng thái server để xác định đã nộp hay chưa. Draft không được tạo lại bởi autosave đến trễ sau khi đã nộp.
6. Chỉ hiển thị “Đã nộp phiếu thành công” khi server xác nhận (qua submit hoặc đọc lại phiếu chính thức), kèm thời điểm server. Khi lỗi, báo rõ chưa xác nhận thành công và cho thử lại/đối chiếu. Phiếu chính thức chỉ xem; không sửa hoặc xóa bởi participant.

### 5.4. Vô hiệu hóa, lịch sử và bầu lại

Giữ nguyên D-01, D-08, D-19:
- Quản trị campaign vô hiệu hóa phiếu với lý do; clear validity pointer, giữ phiếu và item gốc, ghi audit. Không chỉnh nội dung phiếu thay participant. Không tự cấp retry grant.
- Người đã từng nộp, dù phiếu bị vô hiệu hóa, chỉ được nộp tiếp nếu có grant chưa dùng và đủ điều kiện. UI phải phản ánh quyền này; có thể tạo draft của lượt mới nhưng không khôi phục phiếu đã vô hiệu hóa.
- Creator/co-manager được cấp/thu hồi grant chưa dùng; thu hồi không phục hồi phiếu cũ, không cho submit/ghi draft mới sau thu hồi. Grant đã dùng không thu hồi được. Tiêu thụ một lần trong transaction submit mới; audit cấp/thu hồi/tiêu thụ.
- Chỉ phiếu đang có hiệu lực được tính. Lịch sử phiếu bị vô hiệu hóa vẫn có thể xem theo quyền quản trị.

## 6. Quản trị, giao diện participant và API

### 6.1. Quản trị

- Campaign editor: cấu hình chung, completionPolicy, lịch, participant, co-manager, công bố; danh sách hạng mục thêm/sửa/xóa/sắp xếp trước khóa; cấu hình type/min/max/rank/required; danh sách option văn bản, ảnh, sắp xếp theo category.
- Preview màn hình bình chọn đúng cấu hình, không ghi draft/ballot/validity/audit submit của người đang preview.
- Hiển thị khóa cấu hình, lý do và các trường còn được phép sửa; không xóa phiếu khi sửa tiêu đề/ảnh.
- Trang kết quả chung và theo hạng mục, thống kê số phiếu/người đã nộp hợp lệ, số người đã bình chọn từng hạng mục; xem phiếu chi tiết theo từng hạng mục, invalidation, retry grant, lịch sử, audit, xuất Excel.
- Quản trị được xem kết quả chưa công bố trong phạm vi campaign. Không có màn quản trị đọc lựa chọn nháp cá nhân.

### 6.2. Participant

- Hạng mục trình bày thành các section rõ tên, hướng dẫn, bắt buộc/không bắt buộc, chọn một/chọn nhiều/xếp hạng và trạng thái hoàn thành/bỏ qua; giữ lựa chọn khi đổi trang/lọc option và khi chuyển hạng mục.
- Hiển thị tiến độ (số hạng mục hoàn thành / tổng), hạng mục chưa đạt rule, lỗi cụ thể; có thể xóa lựa chọn để bỏ qua hạng mục không bắt buộc.
- Trạng thái lưu nháp dễ thấy: “Đang lưu…”, “Bản nháp đã được lưu trên máy chủ lúc …”, “Chưa lưu được — thử lại”, “Có thay đổi ở thiết bị khác — xem lại bản nháp”. Đừng hiển thị đã lưu nếu request chưa thành công.
- Trọng tâm UX: thông báo nổi bật “Phiếu của bạn chưa được nộp. Bản nháp chưa được tính vào kết quả. Bạn cần nhấn Nộp phiếu và nộp thành công để hoàn tất.”
- Nút “Nộp phiếu bình chọn” tách khỏi lưu nháp; xác nhận theo §5.3. Sau thành công hiển thị phiếu đã nộp, thời điểm, lựa chọn theo hạng mục và trạng thái khóa. Không nhầm lỗi lưu nháp với nộp thành công.
- Hỗ trợ responsive, ngôn ngữ tiếng Việt, phù hợp UI hiện có; không thay thiết kế module khác.

### 6.3. Hợp đồng API nghiệp vụ (đường dẫn chính xác theo convention hiện có)

Các action dưới đây là yêu cầu hành vi, không áp đặt prefix URL hoặc tên controller. Cập nhật TECHNICAL-DESIGN.md và frontend client theo route thực tế; không để tài liệu gọi route giả.

| Action | Điều kiện / dữ liệu |
|---|---|
| Campaign CRUD / config / category CRUD / option CRUD | Quyền quản trị đúng campaign, validate rule, lock, tenant, ảnh; trả cấu trúc categories + options có phân trang phù hợp. |
| Participant view | Campaign, categories/options, rule, quyền tham gia, trạng thái phiếu, draft metadata của chính mình, phiếu chính thức của mình và dữ liệu công bố được phép. |
| GET own draft | Chỉ người dùng đúng scope; trả draft (hoặc chưa có), revision, updatedAt, config revision, lỗi stale cần xử lý. |
| PUT own draft | selections phân nhóm category, expectedRevision, config revision; upsert có kiểm tra concurrency; trả bản đã lưu, revision, updatedAt. |
| POST submit | Draft revision và config revision đã xác nhận; transaction theo §5.3; trả phiếu chính thức/status hoặc lỗi rõ. |
| GET own submitted ballot | Phiếu chính thức theo permission hiện có, tách hạng mục, thời điểm/hiệu lực. |
| Results / ballots / export / audit | Kết quả và phiếu chính thức theo scope/quyền; thống kê theo hạng mục; không trả draft. |
| Invalidate / create/revoke retry grant | Quyền quản trị, lý do/audit, kiểm tra scope và concurrency; giữ hành vi cũ. |

Ví dụ payload nháp minh họa (ID giả, tên field kỹ thuật có thể điều chỉnh đồng bộ):

```json
{
  "expectedRevision": 3,
  "configRevision": 8,
  "categories": [
    { "categoryId": 11, "selections": [{"optionId": 201}] },
    { "categoryId": 12, "selections": [] },
    { "categoryId": 13, "selections": [{"optionId": 301, "rank": 1}] }
  ]
}
```

Hạng mục 13 có thể còn thiếu hạng ở draft. Khi submit, category 13 phải hoàn tất hoặc được bỏ hoàn toàn nếu không bắt buộc. Backend kiểm tra thiếu category kể cả khi client bỏ hẳn category khỏi payload. Mỗi category xuất hiện tối đa một lần. Khi ghi bản nháp, dùng biểu diễn snapshot đầy đủ (PUT replace, không merge âm thầm); category rỗng/bị bỏ nghĩa là chưa chọn. Không nhận client userId, tenant authority, validity hay điểm tự tính. HTTP lỗi theo convention COGI; conflict, validation, forbidden, closed phân biệt được cho FE.

## 7. Kết quả, danh tính và phân quyền

- Nguồn chuẩn duy nhất: phiếu chính thức ACTIVE được validity pointer hiện hành trỏ tới, thuộc campaign/tenant. Không query draft như ballot hoặc dùng bộ đếm client. Kết quả nhóm theo category rồi option; SINGLE/MULTIPLE lượt chọn; RANKED điểm. Loại option xóa logic khỏi kết quả hiện hành; giữ item gốc/lịch sử, không dồn hạng.
- Số người đã bình chọn toàn chiến dịch = số người có phiếu chính thức đang hợp lệ, không phải tổng các category hoặc tổng lượt chọn. Số người đã trả lời một hạng mục = số phiếu hiệu lực có ít nhất một lựa chọn còn hiệu lực trong hạng mục đó; phiếu bỏ qua không tăng số này. Có thể có phiếu hiệu lực nhưng rỗng sau xóa logic option, vẫn tính người đã nộp ở cấp campaign theo D-02. Phân biệt số người và số lượt chọn.
- Đồng điểm đồng hạng, không tự tie-break. Giữ thứ tự hiển thị ổn định.
- Export Excel tổng hợp theo hạng mục/option; phiếu chi tiết có thể truy vết người, campaign, category, option, hạng/điểm, thời điểm, trạng thái theo quyền. Giữ chức năng lịch sử/audit; không export draft.
- Lưu danh tính người gửi chính thức; ẩn danh là chính sách hiển thị, không xóa danh tính. Hai cờ công bố tổng hợp và danh tính + chi tiết độc lập, mặc định ẩn cả hai. Tất cả 4 tổ hợp được hỗ trợ; bật chi tiết nhưng tắt tổng hợp cảnh báo khả năng tự suy ra tổng hợp. Không trả dữ liệu bị ẩn sang client, kể cả metadata/endpoint phụ. Creator/co-manager được xem dữ liệu chính thức và export quản trị không phụ thuộc công bố.
- Quyền tạo theo feature permission COGI. Creator/co-manager active quản trị đúng campaign; chỉ creator quản lý co-manager. Tenant Admin không có bypass/global fallback. Quyền tham gia không cần quyền quản trị; đủ tài khoản, membership đúng tenant và phạm vi toàn tenant/danh sách chỉ định. Người ngoài scope không được truy cập trái quyền. Không thay đổi permission model chung toàn hệ thống.
- Giữ quy tắc thêm/gỡ participant: loại người đã nộp khỏi phạm vi không tự hủy phiếu; chặn thao tác nháp/nộp mới khi không đủ điều kiện. Can thiệp phiếu phải theo invalidation/retry.
- Ảnh option dùng FileAsset/Storage Manager hiện có: chỉ quản lý tham chiếu, không xóa vật lý, không cleanup riêng cho Vote. Không có giới hạn cứng số option ở mức nghiệp vụ; phân trang, giới hạn kỹ thuật rõ ràng, không cắt dữ liệu/mất lựa chọn khi đổi trang.

## 8. Quyết định kế thừa và thay đổi (đối chiếu v1.2-R1)

| Mã baseline | Áp dụng v2.0 |
|---|---|
| D-01 | Giữ: invalidate có lý do, giữ lịch sử, grant bầu lại độc lập; không sửa phiếu người dùng. |
| D-02 | Giữ: xóa logic option, loại điểm/lượt, giữ phiếu gốc/phần còn lại, không dồn hạng. |
| D-03 | Giữ: đồng điểm đồng hạng. |
| D-04 | Giữ: mở thủ công/theo lịch, đóng thủ công/hết hạn, mở lại xác nhận + audit. |
| D-05 | Giữ: công bố tổng hợp và danh tính/chi tiết độc lập, mặc định ẩn. |
| D-06 | Mở rộng: SINGLE/MULTIPLE/RANKED áp dụng riêng mỗi category, thêm completionPolicy và isRequired. |
| D-07 | Giữ Excel; mở rộng theo category. |
| D-08 | Giữ một phiếu chính thức hiệu lực/người/campaign, không phải một phiếu hiệu lực/hạng mục. Chống submit đồng thời. |
| D-09 | Mở rộng khóa lõi sang topology hạng mục, rule category và completionPolicy sau lần submit thành công đầu tiên. Sửa nội dung/ảnh được phép theo baseline. |
| D-10 | Giữ: thêm option khi đang mở có cảnh báo/audit, không tự mở quyền bầu lại. |
| D-11 | Giữ: thay đổi participant không tự hủy phiếu hợp lệ đã nộp, chặn gửi mới khi không đủ điều kiện. |
| D-12 | Giữ: Tenant Admin không bypass creator/co-manager. |
| D-13 | Giữ quyền xem quản trị đối với phiếu chính thức, kết quả, lịch sử, audit; không mở quyền đọc draft cá nhân. |
| D-14 | Giữ: co-manager đủ quyền vận hành, chỉ creator quản lý co-manager. |
| D-15 | Giữ đủ 4 tổ hợp công bố, không rò rỉ dữ liệu ẩn. |
| D-16 | Giữ export quản trị theo quyền; không bắt buộc masking/watermark; không export nháp. |
| D-17 | Giữ vòng đời ảnh/FileAsset thuộc Storage Manager. |
| D-18 | Giữ không có trần option nghiệp vụ, phân trang và giới hạn kỹ thuật minh bạch. |
| D-19 | Giữ revoke grant chưa dùng, không phục hồi phiếu cũ, consume nguyên tử, audit race. |
| D-20 (mới) | Campaign 1..N category, rule riêng; không có mô hình cũ song song. |
| D-21 (mới) | ALL_REQUIRED / ALLOW_PARTIAL; hạng mục tùy chọn có thể bỏ qua; phiếu trống không được nộp. |
| D-22 (mới) | Draft ở server, một bản/người/campaign, autosave, tiếp tục nhiều thiết bị, revision/conflict. |
| D-23 (mới) | Draft không có hiệu lực; chỉ submit thành công mới tạo phiếu chính thức, khóa chỉnh sửa. |
| D-24 (mới) | Dữ liệu thử nghiệm v1 được bỏ, không migrate/backup riêng, chỉ tác động Vote; giữ quy trình backup/deploy chung. |

## 9. Hai ca cấu hình mẫu để nghiệm thu

### YEP — Đăng ký tham dự

- Campaign có một category SINGLE, ALL_REQUIRED.
- 7 option theo đúng thứ tự: “1 người”, “2 người”, “3 người”, “4 người”, “5 người”, “6 người”, “Nhiều hơn 6 người – sẽ nhắn riêng BTC”.
- Định danh từ tài khoản đăng nhập, không hỏi lại tên hoặc ID người đăng ký. Không yêu cầu thu số chính xác của nhóm >6. Thống kê số tài khoản đăng ký và số lượt theo phương án; không giả định >6 là 7 người hoặc tuyên bố tổng số người chính xác.
- Quản trị có thể xem đăng ký theo danh tính và quản lý can thiệp như chiến dịch bình chọn.

### YEP — Bình chọn giải thưởng

- Campaign có các category ví dụ: A SINGLE bắt buộc; B MULTIPLE min=1/max=3 không bắt buộc; C RANKED rankCount=3 không bắt buộc; D SINGLE không bắt buộc.
- ALLOW_PARTIAL: hoàn thành A, bỏ B/C/D -> hợp lệ; chọn A và một phần C -> chưa hợp lệ cho tới khi hoàn thành C hoặc bỏ C. Chuyển ALL_REQUIRED trước khóa -> buộc hoàn thành A,B,C,D.
- Người bình chọn làm dở, thoát ra; từ thiết bị khác mở đúng tài khoản lấy lại bản nháp; nộp thành công một phiếu chung; kết quả tách theo category.
- Tên giải thưởng và đối tượng là ví dụ, quản trị cấu hình động.

## 10. Nghiệm thu bắt buộc và regression

Giữ AC-01..AC-36 của v1.2-R1, điều chỉnh fixture/rule từ campaign sang category chứ không bỏ các hành vi đã duyệt. Các nhóm gồm cách ly tenant, membership, creator/co-manager, khóa core config, lịch mở/đóng, option xóa logic, rank, tie, permission công bố 4 tổ hợp, export, Storage, phân trang, invalidation/grant và concurrency.

| Mã | Kiểm thử bổ sung |
|---|---|
| V2-01 | Tạo campaign một category SINGLE và 7 option như §9; một tài khoản nộp đúng một phương án. |
| V2-02 | Campaign nhiều category với type/min/max/rank khác nhau; frontend editor/workspace và preview render đúng; preview không ghi dữ liệu phiếu. |
| V2-03 | ALL_REQUIRED, thiếu bất kỳ category -> backend từ chối submit; đủ tất cả -> thành công. |
| V2-04 | ALLOW_PARTIAL, bỏ category optional -> được; bỏ required hoặc trống toàn bộ -> từ chối; category optional chọn dở dưới min/thiếu rank -> từ chối cho tới khi đủ hoặc bỏ hẳn. |
| V2-05 | API từ chối category/option/campaign/tenant không khớp, duplicate category/option/rank, chọn vượt max; không tin điểm hoặc userId do client gửi. |
| V2-06 | Draft trống/chọn dở lưu được; không có ballot chính thức/validity; mọi kết quả, số người đã nộp, Excel và quyền công bố không chứa draft. |
| V2-07 | Tự lưu thành công, F5/đăng xuất/đăng nhập/đổi thiết bị đọc lại đúng dữ liệu; UI phân biệt đang lưu/đã lưu/lỗi lưu/chưa nộp. |
| V2-08 | Hai tab hoặc thiết bị sửa cùng revision -> một cập nhật thành công, một conflict, không overwrite âm thầm; race tạo lần đầu cũng an toàn. |
| V2-09 | Autosave đang chạy hoặc failed -> không submit bản cũ; submit đúng revision mới nhất; submit không ghi lại draft từ request đến trễ sau khi đã nộp. |
| V2-10 | Submit hoặc lưu draft khi hết giờ/đóng/bị loại khỏi participant -> từ chối theo quyền; không tự nộp draft còn dở; mở lại hợp lệ được tiếp tục. |
| V2-11 | Cấu hình thay đổi trước khóa -> bản nháp stale được cảnh báo, giữ lựa chọn còn hợp lệ để rà soát; không nộp với rule cũ. Sau submit đầu tiên, cấu trúc/rule/completionPolicy bị khóa vĩnh viễn, lưu nháp không khóa. |
| V2-12 | Submit thành công tạo ballot/items/validity/audit, consume grant nếu có, xóa draft; GET own ballot phản ánh đúng; participant không sửa tiếp. |
| V2-13 | Hai submit song song/retry timeout/submit-save/submit-close -> tối đa một phiếu hiệu lực; client xác minh trạng thái chính thức, không tạo trùng; nếu close thắng thì không nộp được. |
| V2-14 | Lỗi giữa transaction submit -> không để ballot thiếu item, không mất draft, grant không bị consume; lần sau có thể thử lại. |
| V2-15 | Invalidate -> clear validity, giữ lịch sử; không grant thì không ghi draft/nộp lại; grant hợp lệ -> lưu draft mới/nộp; revoke hoặc submit race -> chỉ kết quả hợp lệ, audit đầy đủ. |
| V2-16 | Aggregate nhiều category, có người bỏ qua, có draft, phiếu invalidated, option xóa logic -> số người toàn campaign, người từng category, lượt/điểm và Excel đúng; đồng hạng đúng. |
| V2-17 | Creator/co-manager vs participant vs Tenant Admin ngoài scope; 4 chế độ công bố; không lộ draft, danh tính, kết quả hoặc audit trái quyền qua route phụ. |
| V2-18 | Migration/reset chạy một lần trên DB dev/test có dữ liệu Vote v1; schema mới hoạt động, dữ liệu v1 được phép bỏ; dữ liệu/quyền/file của module khác không đổi; khởi động/upgrade lại không xóa phát sinh Vote v2. |
| V2-19 | FE build/typecheck, BE kiểm tra type/build, kiểm thử API/DB và regression; báo cáo kết quả thực chạy, phần chưa chạy và giới hạn. |

## 11. Bàn giao

Cập nhật BUSINESS-SPEC.md, TECHNICAL-DESIGN.md, schema/migration, routes/controllers/services/policies, frontend API và giao diện, test/fixtures, danh sách API thực tế và release notes. Báo cáo file thay đổi, tổng hợp ca nghiệm thu và lỗi còn lại, phạm vi reset Vote, cách chạy release theo quy trình hiện có. Không tự deploy production.

Các tên vật lý, cấu trúc JSON cụ thể, cách triển khai revision/transaction/index trong tài liệu là quyết định kỹ thuật có thể điều chỉnh theo codebase, miễn đáp ứng không đổi các yêu cầu nghiệp vụ. Đây là tài liệu thiết kế, không phải bằng chứng rằng v2.0 đã được triển khai.


## Phụ lục A — Catalog AC-01..AC-36 kế thừa từ v1.2-R1

Các ca dưới đây được giữ nguyên nội dung gốc để không mất regression khi cập nhật tài liệu. Khi áp dụng v2.0, hiểu rule cấp campaign là rule của category tương ứng; AC-18 áp dụng cho hạng mục bắt buộc hoặc optional đã có lựa chọn, không cấm bỏ hoàn toàn hạng mục optional theo ALLOW_PARTIAL. AC-20 bổ sung khóa cấu trúc hạng mục và completionPolicy theo §4.3. Phiếu trong các ca cũ là phiếu đã nộp chính thức.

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

