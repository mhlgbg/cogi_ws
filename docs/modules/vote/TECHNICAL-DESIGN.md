# COGI Vote Module — Technical Design v1.1 (Final Candidate, R1)

- Status: FINAL CANDIDATE FOR REVIEW (NOT YET APPROVED)
- Date: 18/12/2026
- Scope: Docs-only correction after Phase 3A drift
- Business baseline: [BUSINESS-SPEC.md](./BUSINESS-SPEC.md) v1.2-R1 (immutable source of truth)

---

## 0. Mục tiêu của bản R1

Tài liệu này sửa sai lệch Phase 3A trước đó và bám chặt [BUSINESS-SPEC.md](./BUSINESS-SPEC.md):

- Không đổi nghĩa D-01..D-19.
- Không gán quyết định kỹ thuật thành quyết định nghiệp vụ.
- Bổ sung đầy đủ data model, API contract, state machine, transaction/concurrency và mapping ngữ nghĩa SPEC → Design → Test.

---

## 1. Kiến trúc nền tảng tái sử dụng

### 1.1 Bằng chứng từ source hiện tại

- Tenant context + isolation:
  - [tenant-resolver.ts](E:/Codes/cogi_ws/cogi-admin/src/middlewares/tenant-resolver.ts)
  - [tenant-scope.ts](E:/Codes/cogi_ws/cogi-admin/src/utils/tenant-scope.ts)
- Tenant-scoped permission:
  - [has-tenant-permission.ts](E:/Codes/cogi_ws/cogi-admin/src/policies/has-tenant-permission.ts)
- Campaign-scope pattern tham chiếu:
  - [survey-campaign-user-assignment.ts](E:/Codes/cogi_ws/cogi-admin/src/api/survey-campaign-user-assignment/services/survey-campaign-user-assignment.ts)
  - [survey-campaign-management.ts](E:/Codes/cogi_ws/cogi-admin/src/api/survey-campaign-management/controllers/survey-campaign-management.ts)
- Transaction/concurrency references:
  - [survey.ts](E:/Codes/cogi_ws/cogi-admin/src/api/survey/services/survey.ts)
  - [assignment-identity.ts](E:/Codes/cogi_ws/cogi-admin/src/api/survey-assignment/services/assignment-identity.ts)
- Storage/media:
  - [storage-service.ts](E:/Codes/cogi_ws/cogi-admin/src/services/storage-service.ts)
  - [tenant-storage-upload-access.ts](E:/Codes/cogi_ws/cogi-admin/src/policies/tenant-storage-upload-access.ts)

### 1.2 Biên module Vote

Vote là module nghiệp vụ độc lập, không refactor module Survey trong pha này.

Nhóm API dự kiến:

- `vote-campaign`
- `vote-option`
- `vote-manager`
- `vote-participant`
- `vote-ballot`
- `vote-retry-grant`
- `vote-report`
- `vote-audit-log`

---

## 2. Business consistency (R1-01)

### 2.1 Nguyên tắc bắt buộc

1. Tenant Admin không bypass.
2. Participant đủ điều kiện không cần quyền quản trị.
3. Creator/co-manager xem dữ liệu quản trị đầy đủ, không phụ thuộc trạng thái công bố.
4. D-15 là chính sách visibility (4 tổ hợp), không phải concurrency.
5. D-16 là quyền export quản trị.
6. D-17 là không tự động xóa file vật lý/FileAsset trong Vote.
7. D-18 là không giới hạn cứng tổng số option nghiệp vụ; phải có pagination và giữ lựa chọn hợp lệ khi đổi trang/lọc.
8. D-19 là grant/consume/revoke retry grant + race handling + audit.

### 2.2 Ma trận visibility participant (theo D-15)

| Aggregate publish | Identity+detail publish | Dữ liệu participant thường |
|---|---|---|
| OFF | OFF | Chỉ phiếu của chính mình |
| ON | OFF | Tổng hợp + phiếu của chính mình |
| OFF | ON | Danh tính + chi tiết công bố + phiếu của chính mình; không trả payload tổng hợp |
| ON | ON | Tổng hợp + danh tính + chi tiết công bố + phiếu của chính mình |

Khi `OFF/ON`, backend trả dữ liệu đúng chính sách và cho quản trị cảnh báo có thể suy luận tổng hợp.

---

## 3. Data Model chi tiết (R1-02)

> Ghi chú: tên bảng/cột là đề xuất kỹ thuật; mapping chính xác sang schema Strapi sẽ chốt ở giai đoạn implementation.

## 3.1 `vote_campaigns`

- PK: `id` (bigint)
- Tenant ownership: `tenant_id` (FK -> tenants.id, required)
- Fields:
  - `name` varchar(255) required
  - `description` text nullable
  - `vote_type` enum(`SINGLE`,`MULTIPLE`,`RANKED`) required
  - `min_selections` int nullable
  - `max_selections` int nullable
  - `rank_count` int nullable
  - `rank_score_config` jsonb nullable
  - `status` enum(`DRAFT`,`OPEN`,`CLOSED`) required default `DRAFT`
  - `open_mode` enum(`MANUAL`,`SCHEDULED`) required default `MANUAL`
  - `start_at` timestamptz nullable
  - `end_at` timestamptz nullable
  - `result_published` boolean required default false
  - `identity_detail_published` boolean required default false
  - `core_config_locked_at` timestamptz nullable (set khi có submit thành công đầu tiên)
  - `revision` bigint required default 0 (optimistic concurrency kỹ thuật)
  - audit columns (`created_at`,`updated_at`,`created_by`,`updated_by`)
  - soft-delete columns (`is_deleted` bool default false, `deleted_at`, `deleted_by`)
- Unique constraints:
  - none nghiệp vụ bắt buộc trên name
- Indexes:
  - `idx_vote_campaign_tenant_status (tenant_id, status, is_deleted)`
  - `idx_vote_campaign_tenant_time (tenant_id, start_at, end_at)`
- Delete behavior:
  - campaign dùng soft delete, không hard delete lịch sử liên quan.

## 3.2 `vote_options`

- PK: `id`
- FK:
  - `tenant_id` -> tenants.id (required)
  - `campaign_id` -> vote_campaigns.id (required)
  - `image_asset_id` -> file_assets.id (nullable)
- Fields:
  - `code` varchar(64) nullable
  - `title` varchar(255) required
  - `description` text nullable
  - `display_order` int required default 0
  - soft-delete columns
- Unique constraints:
  - `uq_vote_option_code_per_campaign` on `(tenant_id,campaign_id,code)` where `code is not null and is_deleted=false` (nếu dùng code nghiệp vụ)
- Indexes:
  - `idx_vote_option_campaign_order (tenant_id,campaign_id,is_deleted,display_order,id)`
- Delete behavior:
  - soft delete option; giữ ballot history.
- D-17:
  - thay/gỡ ảnh chỉ đổi reference; không xóa vật lý file hoặc FileAsset.

## 3.3 `vote_managers`

- PK: `id`
- FK: `tenant_id`, `campaign_id`, `user_id`, `assigned_by`
- Fields:
  - `role` enum(`CREATOR`,`CO_MANAGER`) required
  - `status` enum(`ACTIVE`,`INACTIVE`) required default `ACTIVE`
  - `assigned_at` timestamptz required
  - `revoked_at` timestamptz nullable
- Unique constraints:
  - `uq_vote_manager_active (tenant_id,campaign_id,user_id)` where `status='ACTIVE'`
  - `uq_vote_creator_single (tenant_id,campaign_id)` where `role='CREATOR' and status='ACTIVE'`
- Indexes:
  - `idx_vote_manager_campaign (tenant_id,campaign_id,status)`
- Delete behavior:
  - không hard delete; deactivate để bảo toàn lịch sử cấp quyền.

## 3.4 `vote_participants`

- PK: `id`
- FK: `tenant_id`, `campaign_id`, `user_id`, `added_by`, `removed_by`
- Fields:
  - `status` enum(`ACTIVE`,`REMOVED`) required default `ACTIVE`
  - `added_at` required
  - `removed_at` nullable
- Unique constraints:
  - `uq_vote_participant_active (tenant_id,campaign_id,user_id)` where `status='ACTIVE'`
- Indexes:
  - `idx_vote_participant_campaign (tenant_id,campaign_id,status,user_id)`
- Delete behavior:
  - chuyển `REMOVED`, không hard delete.

## 3.5 `vote_ballots`

- PK: `id`
- FK: `tenant_id`, `campaign_id`, `voter_id`, `submitted_by`, `invalidated_by`
- Fields:
  - `submitted_at` timestamptz required
  - `invalidation_status` enum(`ACTIVE`,`INVALIDATED`) required default `ACTIVE`
  - `invalidated_at` timestamptz nullable
  - `invalidation_reason` text nullable
  - `source_retry_grant_id` bigint nullable FK -> vote_retry_grants.id
  - `request_idempotency_key` varchar(128) nullable
- Indexes:
  - `idx_vote_ballot_campaign_submit (tenant_id,campaign_id,submitted_at desc)`
  - `idx_vote_ballot_voter (tenant_id,campaign_id,voter_id,submitted_at desc)`
- Delete behavior:
  - không hard delete ballot.

## 3.6 `vote_ballot_items`

- PK: `id`
- FK: `tenant_id`, `campaign_id`, `ballot_id`, `option_id`
- Fields:
  - `rank_position` int nullable
  - `score_applied` numeric(10,2) required
  - `selection_order` int nullable
  - `created_at`
- Unique constraints:
  - `uq_vote_ballot_item_option_once (tenant_id,ballot_id,option_id)`
  - `uq_vote_ballot_item_rank_once (tenant_id,ballot_id,rank_position)` where `rank_position is not null`
- Indexes:
  - `idx_vote_ballot_item_campaign_option (tenant_id,campaign_id,option_id)`
  - `idx_vote_ballot_item_ballot (tenant_id,ballot_id)`
- Delete behavior:
  - không xóa khi option bị soft delete.

## 3.7 `vote_retry_grants`

- PK: `id`
- FK: `tenant_id`, `campaign_id`, `user_id`, `granted_by`, `revoked_by`, `consumed_by_ballot_id`
- Fields:
  - `status` enum(`GRANTED`,`CONSUMED`,`REVOKED`) required default `GRANTED`
  - `reason` text nullable
  - `granted_at` required
  - `consumed_at` nullable
  - `revoked_at` nullable
  - `consume_tx_id` varchar(64) nullable
- Unique constraints:
  - `uq_retry_grant_open_once (tenant_id,campaign_id,user_id)` where `status='GRANTED'`
- Indexes:
  - `idx_retry_grant_lookup (tenant_id,campaign_id,user_id,status,granted_at desc)`
- Delete behavior:
  - append/history; chỉ đổi trạng thái.

## 3.8 `vote_ballot_validities` (authoritative validity model)

- PK: `id`
- FK:
  - `tenant_id` -> tenants.id
  - `campaign_id` -> vote_campaigns.id
  - `voter_id` -> users.id
  - `valid_ballot_id` -> vote_ballots.id nullable
- Fields:
  - `revision` bigint required default 0
  - `updated_at` required
- Unique constraints:
  - `uq_ballot_validity_subject (tenant_id,campaign_id,voter_id)`
- Integrity checks (DB check/trigger hoặc service transactional check):
  - nếu `valid_ballot_id` not null thì ballot được trỏ phải cùng `tenant_id`,`campaign_id`,`voter_id`.
- Indexes:
  - `idx_ballot_validity_campaign (tenant_id,campaign_id)`
- Delete behavior:
  - không hard delete trong runtime thường.

## 3.9 `vote_audit_logs`

- PK: `id`
- FK: `tenant_id`,`campaign_id`,`actor_user_id`
- Fields:
  - `action_type` varchar(64) required
  - `target_type` varchar(64) required
  - `target_id` varchar(64) required
  - `reason` text nullable
  - `before_data` jsonb nullable
  - `after_data` jsonb nullable
  - `metadata` jsonb nullable
  - `occurred_at` timestamptz required
- Indexes:
  - `idx_vote_audit_campaign_time (tenant_id,campaign_id,occurred_at desc)`
- Delete behavior:
  - append-only.

## 3.10 ERD (Mermaid)

```mermaid
erDiagram
  TENANTS ||--o{ VOTE_CAMPAIGNS : owns
  TENANTS ||--o{ VOTE_OPTIONS : owns
  TENANTS ||--o{ VOTE_MANAGERS : owns
  TENANTS ||--o{ VOTE_PARTICIPANTS : owns
  TENANTS ||--o{ VOTE_BALLOTS : owns
  TENANTS ||--o{ VOTE_BALLOT_ITEMS : owns
  TENANTS ||--o{ VOTE_RETRY_GRANTS : owns
  TENANTS ||--o{ VOTE_BALLOT_VALIDITIES : owns
  TENANTS ||--o{ VOTE_AUDIT_LOGS : owns

  VOTE_CAMPAIGNS ||--o{ VOTE_OPTIONS : has
  VOTE_CAMPAIGNS ||--o{ VOTE_MANAGERS : managed_by
  VOTE_CAMPAIGNS ||--o{ VOTE_PARTICIPANTS : includes
  VOTE_CAMPAIGNS ||--o{ VOTE_BALLOTS : receives
  VOTE_CAMPAIGNS ||--o{ VOTE_RETRY_GRANTS : grants
  VOTE_CAMPAIGNS ||--o{ VOTE_BALLOT_VALIDITIES : validity_for_voter
  VOTE_CAMPAIGNS ||--o{ VOTE_AUDIT_LOGS : audits

  VOTE_BALLOTS ||--o{ VOTE_BALLOT_ITEMS : contains
  VOTE_OPTIONS ||--o{ VOTE_BALLOT_ITEMS : selected_in
  VOTE_BALLOTS ||--o| VOTE_RETRY_GRANTS : consumes_optional
  VOTE_BALLOTS ||--o| VOTE_BALLOT_VALIDITIES : pointed_as_valid
```

---

## 4. Authoritative ballot validity model (R1-03)

Nguồn chuẩn xác định “phiếu hợp lệ hiện hành” là `vote_ballot_validities.valid_ballot_id`, không dùng song song một nguồn chuẩn khác để tránh drift.

### 4.1 Quy tắc chuẩn

1. Mỗi `(tenant,campaign,voter)` có đúng 1 dòng validity.
2. `valid_ballot_id`:
   - null: hiện không có phiếu hợp lệ.
   - not null: ballot hiện hành hợp lệ duy nhất.
3. `vote_ballots.invalidation_status` là lịch sử can thiệp, không là nguồn chuẩn duy nhất để quyết định ballot hiện hành.

### 4.2 Khởi tạo dòng validity khi submit đầu tiên

- Dùng `INSERT ... ON CONFLICT DO NOTHING` theo unique key `(tenant,campaign,voter)` trong transaction.
- Sau đó `SELECT ... FOR UPDATE` dòng vừa tồn tại/tạo ra để lock.
- Nếu hai request đồng thời submit lần đầu: một request giữ lock trước; request còn lại chờ lock và thấy `valid_ballot_id` đã có thì bị từ chối.

### 4.3 Submit transaction (with optional retry grant)

1. Begin transaction.
2. Lock campaign row (`FOR UPDATE`).
3. Kiểm tra trạng thái/time window ngay trong transaction.
4. Lock participant row.
5. Upsert + lock validity row.
6. Nếu `valid_ballot_id` đã có -> reject `409 vote.ballot.already_exists`.
7. Nếu request có retry grant:
   - lock grant row (`FOR UPDATE`)
   - yêu cầu trạng thái `GRANTED`
   - subject phải trùng tenant/campaign/user.
8. Insert ballot.
9. Insert ballot items.
10. Update validity pointer -> ballot mới.
11. Nếu dùng grant: set grant status `CONSUMED`, gắn `consumed_by_ballot_id`.
12. Ghi audit.
13. Commit.

Rollback bất kỳ bước nào: không còn ballot/item/consume nửa chừng.

### 4.4 Invalidate transaction

1. Begin.
2. Lock validity row subject.
3. Xác nhận `valid_ballot_id` đang trỏ đúng ballot cần invalidate.
4. Update ballot `invalidation_status='INVALIDATED'` + reason.
5. Set validity pointer = null.
6. Ghi audit.
7. Commit.

### 4.5 Aggregation/export consistency

- Aggregation truy vấn từ validity pointer + join ballot_items theo `valid_ballot_id` (hoặc snapshot equivalent).
- Export quản trị chi tiết có thể hiển thị cả lịch sử invalidated nhưng phần “kết quả hiện hành” chỉ lấy từ validity pointer.

### 4.6 Provisioning và Strapi sync risk

NOT VERIFIED:

- Tính bền vững của custom constraints/indexes/triggers qua Strapi schema synchronization giữa hai phiên bản backend chạy chung PostgreSQL.
- Cần compatibility gate ở môi trường dev cô lập:
  1. apply schema mới,
  2. khởi động lại backend cũ,
  3. kiểm lại constraint/index còn nguyên.

---

## 5. Retry grant lifecycle (R1-04)

Trạng thái nghiệp vụ:

- `GRANTED`
- `CONSUMED`
- `REVOKED`

Quy tắc:

1. Invalidate ballot không tự động grant.
2. Revoke chỉ áp dụng grant trạng thái `GRANTED`.
3. `CONSUMED` không thể revoke.
4. Revoke không khôi phục ballot cũ.
5. Consume chỉ thành công một lần trong cùng transaction với tạo ballot mới.
6. Audit bắt buộc cho grant/revoke/consume.

Race handling:

- revoke/submit đồng thời: lock cùng grant row; transaction thắng lock trước quyết định kết quả.
- submit/submit cùng grant: lock grant row bảo đảm chỉ một bên consume.

---

## 6. Transaction boundaries và concurrency (R1-05)

## 6.1 Luồng bắt buộc có transaction

1. Submit ballot.
2. Invalidate ballot.
3. Grant retry.
4. Revoke retry.
5. Consume retry (nằm trong submit).
6. Core config update trước/sau first success submit.

## 6.2 Lock ordering chuẩn

1. Campaign row
2. Participant row
3. Validity row
4. Retry grant row (nếu có)
5. Ballot target row (cho invalidate)

Giữ lock ordering cố định để giảm deadlock.

## 6.3 Các race bắt buộc xử lý

- submit/submit
- submit/close
- submit/delete option
- submit/remove participant
- submit/revoke retry
- first submit/update core config
- manager action/remove co-manager

## 6.4 Contention note

- Lock ở granularity `(campaign, participant, subject validity)` thay vì lock toàn campaign cho mọi thao tác đọc.
- Khi lượng submit cao cùng campaign, contention chủ yếu theo từng voter, không phải toàn bộ campaign.

NOT VERIFIED:

- Benchmark thực tế contention cần chạy ở môi trường dev/perf tách biệt trước production.

## 6.5 Sequence diagrams

### Submit

```mermaid
sequenceDiagram
  participant U as User
  participant API as Vote API
  participant DB as PostgreSQL
  U->>API: submit ballot
  API->>DB: begin tx
  API->>DB: lock campaign + participant
  API->>DB: upsert/lock validity row
  API->>DB: lock retry grant (optional)
  API->>DB: insert ballot + items
  API->>DB: update validity pointer
  API->>DB: consume grant (optional)
  API->>DB: insert audit
  API->>DB: commit
  API-->>U: success/failure
```

### Invalidate

```mermaid
sequenceDiagram
  participant M as Manager
  participant API as Vote API
  participant DB as PostgreSQL
  M->>API: invalidate ballot
  API->>DB: begin tx
  API->>DB: lock validity row
  API->>DB: verify pointer target
  API->>DB: mark ballot invalidated
  API->>DB: clear validity pointer
  API->>DB: insert audit
  API->>DB: commit
  API-->>M: success/failure
```

### Retry revoke / consume

```mermaid
sequenceDiagram
  participant M as Manager
  participant U as User
  participant API as Vote API
  participant DB as PostgreSQL
  par revoke
    M->>API: revoke grant
    API->>DB: lock grant row
  and submit
    U->>API: submit with grant
    API->>DB: lock grant row
  end
  DB-->>API: only one tx proceeds first
  API-->>M: revoke result
  API-->>U: submit result
```

---

## 7. Campaign state machine (R1-06)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> OPEN: open_manual
  DRAFT --> OPEN: open_scheduled_time_reached
  OPEN --> CLOSED: close_manual
  OPEN --> CLOSED: end_time_reached
  CLOSED --> OPEN: reopen_manual_with_confirm
```

### Transition table

| From | Event | Condition | To | Audit |
|---|---|---|---|---|
| DRAFT | open_manual | manager scope valid | OPEN | yes |
| DRAFT | open_scheduled_time_reached | now>=start_at | OPEN | yes |
| OPEN | close_manual | manager scope valid | CLOSED | yes |
| OPEN | end_time_reached | now>end_at | CLOSED | yes |
| CLOSED | reopen_manual_with_confirm | manager scope valid + confirm | OPEN | yes |

Visibility flags độc lập với state machine:

- `result_published`
- `identity_detail_published`

Backend kiểm tra state + thời gian thực tế tại transaction submit, không dựa vào frontend/scheduler để bảo vệ nghiệp vụ.

---

## 8. API contract chi tiết (R1-07)

Tất cả endpoint yêu cầu:

- Authenticated user.
- Tenant membership hợp lệ.
- Nested resource phải thuộc đúng tenant/campaign.
- Không expose generic CRUD bỏ qua kiểm soát nghiệp vụ.

### 8.1 Campaign

1. `GET /vote/campaigns/manage`
   - Permission: feature `vote.manage` + manager scope
   - Query: `status`, `keyword`, `page`, `pageSize`
   - Response: danh sách campaign quản trị được.

2. `POST /vote/campaigns`
   - Permission: `vote.campaign.create`
   - Body: `{ name, voteType, ...coreConfig, visibilityConfig }`
   - Validation: D-06, voteType schema, thời gian hợp lệ.
   - Audit: campaign created.

3. `GET /vote/campaigns/:campaignId`
   - Permission: manager hoặc participant tùy endpoint variant.
   - Response shaping theo scope.

4. `PATCH /vote/campaigns/:campaignId`
   - Permission: manager scope
   - Validation: optimistic concurrency qua `revision`
   - Core config lock: nếu `core_config_locked_at` != null thì chặn đổi voteType/rankConfig/min/max/rankCount.
   - Error: `409 vote.campaign.conflict`, `422 vote.campaign.core_config_locked`.
   - Audit: campaign updated.

5. `POST /vote/campaigns/:campaignId/open`
6. `POST /vote/campaigns/:campaignId/close`
7. `POST /vote/campaigns/:campaignId/reopen`
   - Permission: manager scope
   - Audit bắt buộc.

### 8.2 Options

1. `GET /vote/campaigns/:campaignId/options`
   - Permission: manager hoặc participant scope đọc
   - Pagination bắt buộc (`page`, `pageSize`) để đáp ứng D-18.

2. `POST /vote/campaigns/:campaignId/options`
3. `PATCH /vote/campaigns/:campaignId/options/:optionId`
4. `DELETE /vote/campaigns/:campaignId/options/:optionId` (soft delete)
   - Permission: manager scope
   - D-17: chỉ thay đổi reference ảnh, không xóa file vật lý/FileAsset.
   - Audit bắt buộc.

### 8.3 Managers

1. `GET /vote/campaigns/:campaignId/managers`
2. `POST /vote/campaigns/:campaignId/managers` (assign co-manager)
3. `DELETE /vote/campaigns/:campaignId/managers/:managerUserId` (revoke co-manager)
   - Permission: creator-only cho POST/DELETE.
   - Error: `403 vote.manager.creator_only`.
   - Audit bắt buộc.

### 8.4 Participants

1. `GET /vote/campaigns/:campaignId/participants`
2. `POST /vote/campaigns/:campaignId/participants/bulk-add`
3. `POST /vote/campaigns/:campaignId/participants/:userId/remove`
   - Permission: manager scope
   - Remove chỉ chặn submit mới; không xóa ballot cũ.
   - Audit bắt buộc.

### 8.5 Ballot submit/view

1. `POST /vote/campaigns/:campaignId/ballots/submit`
   - Permission: participant scope
   - Body: `{ selections:[{ optionId, rankPosition? }], retryGrantId? }`
   - Validation:
     - vote type rules (D-06),
     - option thuộc campaign và chưa bị soft-delete tại thời điểm submit,
     - state/time valid,
     - uniqueness qua validity pointer.
   - Errors:
     - `403 vote.participant.not_eligible`
     - `409 vote.ballot.already_exists`
     - `409 vote.retry_grant.invalid_state`
     - `422 vote.selection.invalid`
   - Transaction + audit submit bắt buộc.

2. `GET /vote/campaigns/:campaignId/ballots/my`
   - Permission: participant scope
   - Trả ballot của chính người gọi.

### 8.6 Invalidation + retry grant

1. `POST /vote/campaigns/:campaignId/ballots/:ballotId/invalidate`
   - Permission: manager scope
   - Body: `{ reason }`
   - Không tự cấp grant.
   - Audit bắt buộc.

2. `POST /vote/campaigns/:campaignId/retry-grants`
   - Permission: manager scope
   - Body: `{ userId, reason }`
   - Tạo grant trạng thái `GRANTED`.

3. `POST /vote/campaigns/:campaignId/retry-grants/:grantId/revoke`
   - Permission: manager scope
   - Chỉ `GRANTED` được revoke.
   - `CONSUMED` trả `409 vote.retry_grant.already_consumed`.
   - Audit bắt buộc.

4. `GET /vote/campaigns/:campaignId/retry-grants`
   - Permission: manager scope.

### 8.7 Results + visibility

1. `GET /vote/campaigns/:campaignId/results/aggregate`
2. `GET /vote/campaigns/:campaignId/results/details`
   - Permission:
     - manager: always allow.
     - participant: theo matrix D-15.
   - Response shaping:
     - không trả field bị ẩn qua metadata hay error payload.

### 8.8 Excel export (D-16)

1. `GET /vote/campaigns/:campaignId/export/aggregate.xlsx`
2. `GET /vote/campaigns/:campaignId/export/details.xlsx`
   - Permission: creator/co-manager.
   - Tenant Admin ngoài scope: deny.
   - Audit export event.

### 8.9 Audit

1. `GET /vote/campaigns/:campaignId/audit-logs`
   - Permission: creator/co-manager.
   - Participant không truy cập audit quản trị.

---

## 9. Deployment safety và Strapi schema synchronization (R1-08)

### 9.1 Rủi ro Blue-Green

Khi backend cũ và mới dùng chung PostgreSQL:

1. Backend mới tạo schema Vote.
2. Backend cũ khởi động lại có thể tác động schema synchronization.
3. Custom index/constraint có nguy cơ không được giữ nếu không provision đúng cơ chế.

### 9.2 Compatibility gate bắt buộc trước production

NOT VERIFIED trong pha docs này, cần kiểm chứng ở dev cô lập:

1. Apply schema + custom constraints/indexes.
2. Restart backend cũ.
3. Re-check tồn tại của bảng/constraint/index quan trọng:
   - `vote_ballot_validities`
   - `uq_ballot_validity_subject`
   - constraint integrity pointer ballot subject
4. Chạy smoke submit/invalidate/retry.
5. Xác thực rollback app version không làm mất dữ liệu Vote.

### 9.3 Rollback nguyên tắc

- Rollback code version phải giữ nguyên dữ liệu đã tạo.
- Không tác động bảng/schema Survey.
- Feature bật theo cấu hình; không auto-grant.

---

## 10. OPEN / NOT VERIFIED / BLOCKER

### OPEN

1. UI wording khi conflict revision (đề xuất dùng notification hiện có, không mở framework mới).
2. Chính sách dọn dẹp asset mồ côi nằm ngoài Vote v1 (tuân thủ D-17).

### NOT VERIFIED

1. Persistency custom constraints qua Strapi sync trong Blue-Green.
2. Contention/performance thực tế dưới tải cao.

### BLOCKER

- Không có blocker docs-only tại thời điểm này.

---

## 11. Semantic traceability SPEC → Design

## 11.1 BR coverage

| BR | Design section |
|---|---|
| BR-01 | 1, 8 |
| BR-02 | 1, 8 |
| BR-03 | 2, 8 |
| BR-04 | 3, 8 |
| BR-05 | 2, 8 |
| BR-06 | 2, 8 |
| BR-07 | 8.5 |
| BR-08 | 8.5 |
| BR-09 | 3, 8.5 |
| BR-10 | 3.2, 8.2 |
| BR-11 | 2.2, 7 |
| BR-12 | 7, 8.5 |
| BR-13 | 8.5 |
| BR-14 | 3.2, 8.2 |
| BR-15 | 2.2, 8.7 |
| BR-16 | 2.2, 8.7 |
| BR-17 | 3.9, 8.9 |

## 11.2 D coverage

| D | Design section |
|---|---|
| D-01 | 4.4, 8.6 |
| D-02 | 3.2, 8.2 |
| D-03 | 8.7 |
| D-04 | 7, 8.1 |
| D-05 | 2.2, 8.7 |
| D-06 | 8.5 |
| D-07 | 8.8 |
| D-08 | 4, 6 |
| D-09 | 3.1, 8.1 |
| D-10 | 8.2 |
| D-11 | 3.4, 8.4 |
| D-12 | 2.1, 8 |
| D-13 | 2.1, 8.7, 8.9 |
| D-14 | 3.3, 8.3 |
| D-15 | 2.2, 8.7 |
| D-16 | 8.8 |
| D-17 | 3.2, 8.2 |
| D-18 | 8.2 (pagination), 8.5 (selection persistence requirement FE/API) |
| D-19 | 5, 6, 8.6 |

## 11.3 AC coverage

Từng AC có test case thực thi trong [ACCEPTANCE-TESTS.md](./ACCEPTANCE-TESTS.md), mapping chi tiết ở mục 3 của tài liệu đó.

---

## 12. Phase 4A implementation notes (2026-12-19)

Các điểm đã triển khai và kiểm chứng runtime trong môi trường development cô lập:

1. Vote foundation migration + physical constraints/indexes:
   - [20261219_001_add_vote_foundation_tables.js](E:/Codes/cogi_ws/cogi-admin/database/migrations/20261219_001_add_vote_foundation_tables.js)
2. Service nền tảng transaction/concurrency/authorization:
   - [vote-foundation.ts](E:/Codes/cogi_ws/cogi-admin/src/services/vote-foundation.ts)
3. Unit test:
   - [vote-phase4a-foundation.unit.test.js](E:/Codes/cogi_ws/cogi-admin/scripts/vote-phase4a-foundation.unit.test.js)
4. PostgreSQL integration + concurrency/rollback + constraint verification:
   - [vote-phase4a-foundation.integration.test.js](E:/Codes/cogi_ws/cogi-admin/scripts/vote-phase4a-foundation.integration.test.js)

Ghi chú cập nhật thực tế:

- `valid_ballot_id` trong `vote_ballot_validities` là nguồn chuẩn duy nhất cho phiếu hợp lệ hiện hành.
- Có thêm `has_historical_ballot` để phân biệt:
  - chưa từng submit thành công,
  - đã có phiếu hợp lệ hiện tại,
  - từng có phiếu nhưng hiện không có phiếu hợp lệ (chỉ cho submit lại khi có retry grant hợp lệ).
- Mode `ALL_TENANT` kiểm tra eligibility dựa trên membership active ở `user_tenants` + relation link tables, không yêu cầu pre-create toàn bộ participant rows.
- `core_config_locked_at` được set trong cùng transaction của submit đầu tiên thành công; rollback test xác nhận không để lock sai.
- DB-level subject integrity được chốt bằng composite uniqueness + composite FK trên validity pointer, ballot items và consumed-grant pointer.

---

## 13. Phase 4A-R1 remediation notes (2026-12-19)

Các thay đổi đã áp dụng trong source:

1. Submit xác định thời điểm bằng `clock_timestamp()` của PostgreSQL sau campaign lock; không dùng client timestamp.
2. ASSIGNED và ALL_TENANT đều kiểm tra active tenant membership; manager mutations cũng kiểm tra active tenant membership.
3. Mutation Vote thống nhất lock `vote_campaigns` trước authorization.
4. Retry grant prerequisite kiểm tra validity row hiện tại không có valid pointer và có ballot invalidated.
5. Ranked score cấu hình được validate từng rank; thiếu/âm không được thay bằng score 0.
6. Test hooks bị fail-closed ngoài `NODE_ENV=test` và guard `COGI_VOTE_TEST_DATABASE=1`.
7. Migration 001 không còn blanket catch; unsupported database fail.
8. Forward-only corrective migration 002 bổ sung parent subject FK, rank unique và grant status consistency.
9. Integration runner thêm disposable database guard và schema-only clone/cleanup cơ chế.

Remaining blockers:

- R1-06: old-version Blue-Green/rollback chưa được verify.
- R1-07: disposable Strapi bootstrap hiện bị chặn bởi plugin content-releases thiếu schema/metadata khi clone schema-only; không coi chạy như vậy là integration evidence hợp lệ.
