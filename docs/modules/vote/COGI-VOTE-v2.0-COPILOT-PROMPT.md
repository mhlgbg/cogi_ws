# Prompt Copilot — Triển khai COGI Vote v2.0

> Cách dùng: Đặt file đặc tả COGI-VOTE-BUSINESS-SPEC-v2.0.md cùng workspace hoặc trong `docs/modules/vote/`. Mở Copilot Agent ở repository COGI có cả backend Strapi v5 và frontend React; gửi toàn bộ chỉ thị bên dưới. Không triển khai production từ prompt này.

---

Bạn là kỹ sư triển khai COGI Multi-tenant Framework. Hãy **triển khai thật, đồng bộ, nhanh gọn module Vote v2.0** theo tài liệu `COGI-VOTE-BUSINESS-SPEC-v2.0.md` đi kèm. Đọc đầy đủ đặc tả này, AGENTS.md, `docs/modules/vote/BUSINESS-SPEC.md`, `TECHNICAL-DESIGN.md` và code thực tế. Nếu tài liệu v1 mâu thuẫn v2.0, v2.0 là baseline đích; vẫn giữ các quyết định D-01..D-19 không bị thay đổi. Không dừng ở khảo sát hoặc đề xuất.

## 1. Bối cảnh đã xác minh qua báo cáo rà soát

Theo báo cáo Copilot trước đó, Vote đang có:
- Rule `voteType/minSelections/maxSelections/rankCount` ở VoteCampaign, VoteOption gắn trực tiếp campaign; submit nhận selections phẳng; `VoteBallotWorkspace.jsx` render theo campaign.voteType.
- Campaign có DRAFT nhưng phiếu chưa có bản nháp; `vote_ballots` chỉ có hiệu lực ACTIVE/INVALIDATED.
- Có validity pointer `vote_ballot_validities.valid_ballot_id`, khóa `core_config_locked_at`, kiểm tra scope, invalidation, retry grant + audit/transaction, participant view và xem phiếu đã nộp.
- Các điểm vào khảo sát thực tế: `20261219_001_add_vote_foundation_tables.js`, `vote-campaign.ts`, `vote-foundation.ts`, `CampaignFormPage.jsx`, `VoteBallotWorkspace.jsx`. Không giả định chỉ có các file này. Tìm chính xác mọi schema, migration, service, controller, route, policy, test, seed, shared helper và FE client liên quan.
- Route thực tế có thể khác TECHNICAL-DESIGN cũ; dùng route thực tế hoặc sửa đồng bộ, cập nhật tài liệu.

Chủ dự án đã chốt: **mọi dữ liệu Vote v1 đều là thử nghiệm, cho phép bỏ. Không cần migrate dữ liệu cũ, không backup riêng Vote, không backward compatibility với mô hình/API v1.** Quy trình deploy production đã có backup toàn hệ thống, tiếp tục giữ nguyên. Không ảnh hưởng module nào khác.

## 2. Mục tiêu phải hoàn thành trong một lượt triển khai

1. Một mô hình Campaign → Category → Option thống nhất. Campaign 1..N category; một category = chiến dịch đơn giản. Rule SINGLE/MULTIPLE/RANKED, min/max, rankCount/weights và isRequired thuộc từng category.
2. Campaign có completionPolicy ALL_REQUIRED (mặc định) / ALLOW_PARTIAL. ALLOW_PARTIAL được bỏ optional, phải hoàn thành required; category optional đã chọn dở phải hoàn tất hoặc bỏ hẳn. Cấm nộp cả phiếu trống.
3. Bổ sung bảng/khái niệm VoteBallotDraft riêng, một bản nháp server/người/campaign, tự lưu, revision, updatedAt, configRevision. Không dùng Campaign DRAFT hoặc localStorage làm bản nháp; chấp nhận lưu chưa hoàn thành, không chấp nhận ID sai scope/duplicate/vượt max.
4. Participant tải draft từ server, tiếp tục sau F5/đăng xuất/đổi thiết bị; xử lý conflict đa tab/thiết bị và thay đổi cấu hình, không âm thầm ghi đè hoặc chọn thay.
5. FE tự lưu, hiển thị trạng thái đang lưu/đã lưu trên server/lỗi/conflict và thông báo nổi bật **“Phiếu của bạn chưa được nộp. Bản nháp chưa được tính vào kết quả.”** Nút nộp riêng, xác nhận các hạng mục bỏ qua, chỉ báo thành công khi server xác nhận.
6. Submit dùng revision bản nháp đã lưu đồng bộ với nội dung người dùng thấy. Transaction kiểm tra scope/giờ/campaign/rule/revision/validity/grant, tạo ballot + items, validity pointer, audit, khóa cấu hình, consume grant nếu có, xóa draft đã dùng; rollback giữ draft/grant. Chống submit trùng, autosave đến trễ, close/submit và revoke/submit race.
7. Giữ nguyên khóa phiếu sau khi nộp, xem lại phiếu, invalidation có lý do, lịch sử, retry grant độc lập với invalidation, revoke/consume một lần. Sau lần nộp đầu tiên khóa rule/topology hạng mục và completionPolicy; vẫn cho sửa text/ảnh, thêm option, xóa logic option theo baseline.
8. Quản trị đầy đủ category/option, preview không ghi dữ liệu, thống kê/xem chi tiết/export Excel theo category, thống kê số người cấp chiến dịch không cộng trùng người giữa category. Chỉ tính ballot chính thức đang hiệu lực. Không tính/hiển thị/export lựa chọn nháp.
9. Duy trì đầy đủ phân quyền creator/co-manager, participant, tenant isolation, feature permission tạo, không Tenant Admin bypass; hai cờ công bố độc lập; audit; FileAsset/Storage Manager.
10. Nghiệm thu hai use case YEP ở §9 đặc tả, nhưng không hard-code nghiệp vụ YEP thành module riêng.

## 3. Cách làm nhanh, giới hạn thay đổi

- Trước khi sửa: kiểm tra hiện trạng và dependency, xác định schema vật lý/query conventions, bảo toàn chức năng hiện có. Lập kế hoạch ngắn theo file/nhóm, rồi triển khai ngay; không chờ thêm phê duyệt giữa các nhóm.
- Tái sử dụng foundation services, tenant/permission helpers, validity, transaction, retry, audit, storage, UI components, route conventions và tests. Không refactor module không liên quan, không thêm thư viện nếu không cần.
- Chọn schema đích thống nhất; bỏ rule trùng cấp campaign và luồng submit phẳng cũ. Bổ sung categoryId đúng scope trên options/items; nếu giữ campaignId để tối ưu thì bảo đảm nhất quán.
- Migration một lần, version hóa theo chuẩn repo, có thể reset dữ liệu Vote v1 của tất cả tenant nếu cần. **Chỉ xử lý bảng/record thuộc Vote**, kiểm tra FK/phụ thuộc shared user/tenant/membership/permissions/file; không reset DB, không xóa dữ liệu module khác, không xóa file vật lý, không dùng CASCADE mù quáng. Không yêu cầu backup riêng Vote và không viết công cụ migrate nội dung v1. Không sửa bất cẩn migration đã chạy; ưu tiên migration v2 mới. Không đặt lệnh reset ở seed/bootstrap/startup mỗi lần chạy.
- Kiểm thử migration trên DB test/dev cô lập (không chạy lệnh xóa ở DB production). Xác minh restart/re-run không reset dữ liệu v2. Nếu phát hiện FK/phụ thuộc có thể ảnh hưởng module khác hoặc không xác minh được môi trường là dev/test thì dừng đúng thao tác phá dữ liệu đó, báo rõ; vẫn tiếp tục phần code/test an toàn.
- Backend phải bảo vệ tất cả invariant bằng DB constraint/transaction và validation, không dựa vào giao diện. Lock/revision bảo vệ mọi race thiết yếu; hạn chế log payload draft/PII.
- Đồng bộ frontend, không để route/API legacy chạy theo rule v1. Dùng trang quản trị hiện có, i18n tiếng Việt, responsive. Giữ phân trang option và không mất lựa chọn khi đổi trang/lọc.
- Nếu implementation cũ có naming khác, ưu tiên convention repository, ghi mapping vào technical design. Không thay đổi nghiệp vụ đã chốt chỉ vì tiện code.
- Không lôi thêm module Survey hay Registration vào. Không phát triển tính năng ngoài phạm vi.

## 4. Trình tự triển khai

**A. Schema + backend/API**
- Viết migration/schema v2; category/option/item/draft relations, uniqueness, index, configRevision và validity constraints.
- Refactor rule, category CRUD, validation, preview/participant view, draft read/write, submit transaction, lifecycle và aggregate/export theo hạng mục.
- Bảo toàn tenant/creator/co-manager/participant scoping, hai cờ công bố, retry/invalidation/audit. Chống concurrency.
- Cập nhật seed/test fixture cho mô hình mới, giữ phân quyền và chức năng chính xác.

**B. Frontend**
- Campaign editor completionPolicy + category editor, rules + option manager theo hạng mục; lock UI.
- Workspace render theo categories; state theo category; load/auto-save/revision/conflict/server status; submit confirmation; view submitted.
- Results/ballots/history/audit/export theo category; kiểm tra UI ở SINGLE một hạng mục và multi-category (có partial). Preview không ghi nháp.

**C. Kiểm thử và tài liệu**
- Chạy các test cũ và cập nhật fixture theo v2; giữ hành vi D-01..D-19, AC-01..AC-36; triển khai test cho V2-01..V2-19 tại §10.
- Kiểm tra thực tế DB dev/test, BE typecheck/build, FE build/typecheck theo package scripts có sẵn và kiểm thử luồng API/UI. Có ca hai submit đồng thời, submit/close, submit/revoke, submit/save, rollback, revision conflict, tenant/campaign trái scope, draft không tính kết quả, 4 tổ hợp công bố, migration một lần. Không báo PASS nếu chỉ đọc code.
- Đối chiếu từng tiêu chí; nếu thiếu test hoặc môi trường, báo rõ cái gì chưa kiểm tra và cách kiểm tra.
- Cập nhật `docs/modules/vote/BUSINESS-SPEC.md` từ đặc tả v2.0, `TECHNICAL-DESIGN.md` theo schema/routes/transaction thực tế, hướng dẫn quản trị/tham gia ngắn và release notes. Không giữ tài liệu API sai đường dẫn.

## 5. Kết thúc và báo cáo

Không tự deploy production, không trực tiếp reset dữ liệu Vote production, không thay đổi quy trình backup toàn hệ thống. Chuẩn bị migration/release để sử dụng quy trình triển khai production có sẵn khi chủ dự án yêu cầu.

Trả lại báo cáo ngắn nhưng có bằng chứng:
1. Hoàn thành gì, phần chưa hoàn thành.
2. Danh sách file tạo/sửa và mapping schema (bảng, key, FK/unique/index), API thực tế (method + endpoint + payload chính).
3. Chính sách reset Vote v1: chính xác đối tượng bị reset, thao tác thực hiện trong môi trường nào, bằng chứng không ảnh hưởng dữ liệu ngoài Vote; xác nhận không backup riêng, không migrate v1, không deploy.
4. Luồng quản trị, bản nháp, submit, kết quả và cấp quyền bầu lại; cách kiểm soát concurrency.
5. Bảng kết quả V2-01..V2-19 và regression baseline, command/test đã thực chạy, số pass/fail, lỗi còn lại.
6. Cách chủ dự án tự thử 2 chiến dịch YEP; các bước chuẩn bị release theo hệ thống deployment hiện có.

Ưu tiên hoàn thành đúng, nhanh và gọn; không biến lần nâng cấp này thành một dự án tái cấu trúc toàn hệ thống.
