# COGI Vote — Technical Design (v2.0 implemented)

Ngày cập nhật: 25/12/2026

## 1) Schema đích

Migration áp dụng: `cogi-admin/database/migrations/20261225_001_vote_v2_reset_and_schema.js`
Migration bổ sung non-destructive: `cogi-admin/database/migrations/20261225_002_vote_v2_add_category_display_mode.js`

### Bảng chính

- `vote_campaigns`
  - `completion_policy`
  - `config_revision`
  - `core_config_locked_at`
  - trạng thái campaign/open window/publish flags như v1
- `vote_categories`
  - `campaign_id`
  - `vote_type`, `min_selections`, `max_selections`, `rank_count`, `rank_weights`, `is_required`
  - `display_mode`: `TEXT_LIST | IMAGE_LIST | IMAGE_GRID` (default `TEXT_LIST`)
- `vote_options`
  - gắn `category_id` + `campaign_id`
- `vote_ballot_drafts`
  - unique `(tenant_id, campaign_id, voter_id)`
  - `draft_revision`, `config_revision`, `selections_json`
- `vote_ballots`
- `vote_ballot_items`
  - bổ sung `category_id`
- `vote_ballot_validities`
- `vote_retry_grants`
- `vote_managers`, `vote_participants`, `vote_audit_logs`

### Nguyên tắc dữ liệu

- Tenant/campaign scope được enforce bằng FK + service validation.
- `vote_ballot_validities.valid_ballot_id` là nguồn chuẩn phiếu hiệu lực.
- Draft không tham gia aggregate/export.
- Reset dữ liệu Vote v1 qua migration v2, không migrate backward.

## 2) API thực tế (backend)

File route: `cogi-admin/src/api/vote-campaign/routes/vote-campaign.ts`

### Campaign / config

- `GET /vote/campaigns`
- `POST /vote/campaigns`
- `GET /vote/campaigns/:id`
- `PUT /vote/campaigns/:id`
- `POST /vote/campaigns/:id/open`
- `POST /vote/campaigns/:id/close`

### Category / option

- `POST /vote/campaigns/:id/categories`
- `PUT /vote/campaigns/:campaignId/categories/:categoryId`
- `DELETE /vote/campaigns/:campaignId/categories/:categoryId`
- `POST /vote/campaigns/:id/options`
- `PUT /vote/campaigns/:campaignId/options/:optionId`
- `DELETE /vote/campaigns/:campaignId/options/:optionId`

### Participant flow

- `GET /vote/my-campaigns`
- `GET /vote/campaigns/:id/submit-context`
- `GET /vote/campaigns/:id/draft`
- `PUT /vote/campaigns/:id/draft`
- `POST /vote/campaigns/:id/submit`
- `GET /vote/campaigns/:id/participant-view`

### Admin operations

- `GET /vote/campaigns/:id/tenant-users`
- `POST /vote/campaigns/:id/participants`
- `DELETE /vote/campaigns/:id/participants/:participantId`
- `POST /vote/campaigns/:id/managers`
- `DELETE /vote/campaigns/:id/managers/:managerUserId`
- `GET /vote/campaigns/:id/ballots`
- `POST /vote/campaigns/:campaignId/ballots/:ballotId/invalidate`
- `POST /vote/campaigns/:id/retry-grants`
- `POST /vote/campaigns/:id/retry-grants/:grantId/revoke`
- `GET /vote/campaigns/:id/results`
- `GET /vote/campaigns/:id/audit-logs`
- `GET /vote/campaigns/:id/export`

## 3) Concurrency / transaction

### Draft save

- Optimistic concurrency theo `expectedRevision`.
- Conflict trả lỗi để FE reload/rà soát.
- Draft luôn lưu theo snapshot replace (`categories[]`), không merge âm thầm.

### Submit

Submit dùng transaction:

1. lock campaign
2. check open window + participant scope
3. lock validity row
4. lock draft row và validate `draftRevision` + `configRevision`
5. validate selections theo category rules + completion policy
6. tạo ballot + ballot items
7. update validity pointer
8. consume retry grant nếu có
9. xóa draft đã submit
10. ghi audit

Rollback giữ draft/grant nếu lỗi.

## 4) Frontend module

Thư mục: `cogi-framework/src/modules/vote/`

- Campaign editor có completion policy.
- Category editor + option editor theo category.
- Category editor hỗ trợ chọn kiểu hiển thị phương án theo từng hạng mục.
- Ballot workspace:
  - render theo sections category
  - render phương án theo `display_mode` bằng shared renderer (preview / submit / review ballot)
  - autosave draft server-side
  - trạng thái save rõ ràng
  - submit qua `draftRevision + configRevision`
  - hiển thị cảnh báo “draft chưa được tính kết quả”.

## 5) Lưu ý vận hành

- Không chạy reset Vote trong bootstrap/startup.
- Migration v2 chỉ áp dụng ở dev/test trước khi vào production flow.
- Không tác động module ngoài Vote.

