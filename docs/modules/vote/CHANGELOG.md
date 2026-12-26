# Vote Module Documentation Changelog

## 2026-12-25 (Category display mode per VoteCategory)

- Added non-destructive migration `20261225_002_vote_v2_add_category_display_mode.js` to add `vote_categories.display_mode` with default `TEXT_LIST`.
- Extended category payload/backend validation with `displayMode: TEXT_LIST | IMAGE_LIST | IMAGE_GRID`.
- Allowed display-mode-only category updates without bumping `config_revision` (does not invalidate draft business revision).
- Added management UI for display mode in campaign create + category create/edit.
- Added shared option renderer for preview, real voting and submitted-ballot review.
- Supported image list/grid render modes with image zoom, no-image fallback, clear selected/unselected state, and ranked rank/score labels.
- Updated Vote business/technical docs to include display mode behavior.

## 2026-12-25 (Vote v2.0 category + draft baseline)

- Implemented Vote v2 schema reset migration for Campaign -> Category -> Option plus server-side draft table.
- Added safety guard in reset migration to refuse destructive reset when existing data already matches Vote v2 shape.
- Added campaign completion policy (`ALL_REQUIRED` / `ALLOW_PARTIAL`) and per-category voting rules.
- Added participant draft APIs (`GET/PUT /vote/campaigns/:id/draft`) with revision-based optimistic concurrency.
- Refactored submit flow to consume confirmed draft revision/config revision in one transaction.
- Added category CRUD APIs and frontend management UI.
- Refactored participant ballot workspace to section-by-category rendering with autosave and explicit not-submitted warning.
- Updated business/technical docs to v2.0 baseline and actual route set.

## 2026-12-20 (Ballot presentation and result UX)

- Added tenant-campaign presentation config using TenantConfig, without schema migration.
- Supported `list`, `grid` and `cards` ballot layouts plus image/description visibility flags.
- Shared presentation config across real voting and preview.
- Excluded DRAFT campaigns from participant listing and direct participant/submit context.
- Added empty-result state and percentage bars to result views.
- Multiple-choice percentages use valid ballot count and may exceed 100%.

## 2026-12-19 (Ranked ballot rank selectors)

- Replaced ranked checkbox UI with one searchable selector per configured rank.
- Rank count and score labels now come from campaign `rankCount` and `rankScoreConfig`.
- Options already assigned to another rank are excluded from that selector.
- Ranked selections can be changed or cleared before submission.
- Rank selectors show option image and description.
- Submit remains disabled until every required rank is assigned.
- Applied through the shared workspace to both real voting and preview; payload remains `{ optionId, rankPosition }`.

## 2026-12-19 (Vote preview modal and runtime fix)

- Fixed `displayedBallot is not defined` by moving derived render state outside submit handlers.
- Extracted shared `VoteBallotWorkspace` for real voting and preview.
- Changed campaign preview from navigation to an in-place XL responsive modal.
- Preview refreshes on every modal open through the existing read-only preview API.
- Closing preview preserves campaign tab, scroll position and administration state.
- Added runtime SSR rendering checks for both real and preview workspace modes.

## 2026-12-19 (Ballot status correction and preview)

- Audited VKL Runners campaign 67: `valid_ballot_id=73`, ballot 73 `ACTIVE`, no retry grant.
- Fixed frontend ballot status rendering to use explicit enum mapping instead of treating every non-`ACTIVE` value as invalidated.
- Standardized Vote UI terminology for campaign, ballot, grant and ranked labels.
- Corrected ballot management actions to depend on validity pointer/current state and active retry grant.
- Removed the unused “Chờ invalidation” control.
- Added manager-only Vote preview using the real ballot UI component.
- Preview submit is frontend-only; it does not call the ballot submit API or mutate database/audit/result state.
- Added rollback-only local verification that campaign metadata update leaves campaign 67 validity pointer and ballot status unchanged.

## 2026-12-19 (Participant ballot experience)

- Added personal campaign status separate from campaign status on `/vote/my-campaigns`.
- Added authenticated-voter response with action state: Bình chọn, Xem phiếu or Bình chọn lại.
- Extended participant view to show latest personal ballot including invalidated history.
- Added read-only ballot details: option, description, image, rank, recorded score and submitted time.
- Added closed-campaign ballot review and retry-only form display when a valid retry grant exists.
- Kept all personal ballot queries scoped by authenticated user + tenant; no voter ID accepted by the API.

## 2026-12-19 (Full Vote management workspace)

- Replaced the basic Vote detail page with eight administration tabs:
  overview, configuration, options, participants, managers, ballots, results, audit.
- Completed campaign create/edit forms for SINGLE, MULTIPLE and RANKED voting.
- Added option descriptions and FileAsset-backed images.
- Added tenant member selectors for participants and co-managers.
- Added ballot history, invalidate-with-reason, retry-grant/revoke flows.
- Added result aggregation with shared ranking and Excel export.
- Added participant visibility according to the two publication flags.
- Restricted campaign management lists to actual creator/co-manager scope; no Tenant Admin bypass.
- Added participant workspace `/vote/my-campaigns` with membership/assignment eligibility.
- Kept INFRA-TEST-01/disposable PostgreSQL acceptance pending; build/unit verification only.

## 2026-12-19 (Practical implementation of Vote management)

- Added backend custom API for campaign CRUD, open/close, options, participants and ballot submit.
- Reused `vote-foundation.ts` for tenant membership, manager scope, validity, retry grant and transaction primitives.
- Added frontend Vote module with:
  - campaign list,
  - campaign create form,
  - campaign detail/options/participants,
  - open/close controls,
  - participant submit page.
- Registered `vote.campaign.manage` in frontend routes and local module seed definition.
- Applied additive migrations `20261219_001` and `20261219_002` to local development database without reset.
- INFRA-TEST-01/disposable PostgreSQL acceptance remains pending; no PASS status was assigned.

## 2026-12-19 (Phase 4A-R1-V verification closure)

- Verified immutable Business Specification SHA-256.
- Added dedicated disposable PostgreSQL role/database provisioning with cleanup.
- Removed manual migration-up calls from integration bootstrap path.
- Recorded real bootstrap blockers:
  - clean DB: migration `20260414_001_add_tenant_to_article_category.js` fails because `categories` is not present;
  - schema-clone: Strapi content-releases/bootstrap metadata is inconsistent.
- Unit tests remain 4/4 PASS and backend build remains PASS.
- 13 integration test cases were not executed because Strapi bootstrap failed before test hooks.
- Same-version restart and Blue-Green compatibility remain NOT VERIFIED/BLOCKER.

## 2026-12-19 (Phase 4A-R1 targeted remediation)

- Applied server-side post-lock deadline decision using PostgreSQL `clock_timestamp()`.
- Added active tenant membership checks for participants and managers.
- Changed mutation locking to campaign-first before authorization.
- Strengthened retry grant prerequisites to require no current valid ballot plus invalidated ballot history.
- Added ranked score fail-closed validation.
- Replaced migration blanket catches with fail-closed PostgreSQL provisioning.
- Added forward-only R1 corrective migration.
- Added disposable test runner guard and cleanup runner.
- Acceptance evidence is now marked partial/not verified where runtime proof is blocked.

## 2026-12-19 (Phase 4A foundation implementation)

### Backend foundation + verification evidence

- Added Vote foundation migration:
  - [20261219_001_add_vote_foundation_tables.js](E:/Codes/cogi_ws/cogi-admin/database/migrations/20261219_001_add_vote_foundation_tables.js)
- Added foundation service:
  - [vote-foundation.ts](E:/Codes/cogi_ws/cogi-admin/src/services/vote-foundation.ts)
- Added unit test:
  - [vote-phase4a-foundation.unit.test.js](E:/Codes/cogi_ws/cogi-admin/scripts/vote-phase4a-foundation.unit.test.js)
- Added PostgreSQL integration/concurrency/rollback/constraint test:
  - [vote-phase4a-foundation.integration.test.js](E:/Codes/cogi_ws/cogi-admin/scripts/vote-phase4a-foundation.integration.test.js)

### Documentation updates

- Updated [TECHNICAL-DESIGN.md](./TECHNICAL-DESIGN.md) with Phase 4A implementation notes (runtime-verified invariants).
- Updated [ACCEPTANCE-TESTS.md](./ACCEPTANCE-TESTS.md) status from `NOT RUN` to `PARTIAL RUN (Phase 4A foundation)` and marked executed VAT subset as `PASS (Phase 4A foundation)`.
- Kept [BUSINESS-SPEC.md](./BUSINESS-SPEC.md) unchanged.

## 2026-12-18 (Phase 3A-R1 correction)

### BUSINESS-SPEC v1.2-R1 (restored, immutable copy)

- Replaced [BUSINESS-SPEC.md](./BUSINESS-SPEC.md) by exact content from reviewer attachment `COGI-VOTE-BUSINESS-SPEC-v1.2-R1.md`.
- Verified SHA-256 alignment with provided checksum:
  - `b21f5b4b6f757bb202a0337b0566143a1643a795f92a34a11275ca064502bef5`
- No paraphrase/rewrite of business decisions D-01..D-19.

### TECHNICAL-DESIGN v1.1 (final-candidate, corrected)

- Updated [TECHNICAL-DESIGN.md](./TECHNICAL-DESIGN.md) to remove semantic drift from prior v1.0 draft.
- Corrected business alignment:
  - D-15 as visibility policy (4 combinations),
  - D-16 as export authorization policy,
  - D-17 as no automatic physical file/FileAsset deletion in Vote,
  - D-18 as no hard business cap on option count + pagination/selection persistence,
  - D-19 as retry grant grant/consume/revoke lifecycle.
- Added complete data model details (fields/types/FK/constraints/indexes/delete behavior/history).
- Added one authoritative validity model using `vote_ballot_validities` pointer and clarified aggregation consistency.
- Added transaction boundaries, lock ordering, race scenarios, and sequence diagrams (submit/invalidate/retry).
- Added state diagram + transition table and backend enforcement notes.
- Expanded to concrete API contract (method, URL, auth/scope, validation, error codes, transaction/audit requirements).
- Added Blue-Green/Strapi schema-sync safety analysis and explicit NOT VERIFIED compatibility gate.

### ACCEPTANCE-TESTS v1.1 (corrected catalog)

- Updated [ACCEPTANCE-TESTS.md](./ACCEPTANCE-TESTS.md) to scenario-level executable catalog.
- Each test now includes preconditions, steps, expected results, and status (`NOT RUN`).
- Added/adjusted tests for mandatory R1 points:
  - 4 visibility combinations,
  - warning for OFF aggregate + ON detail,
  - participant access boundaries,
  - creator/co-manager export permissions,
  - no Tenant Admin bypass,
  - image reference changes without physical deletion,
  - option pagination + selection persistence,
  - retry grant revoke/consume race and rollback integrity,
  - core config lock persistence after first successful ballot.
- Added semantic mapping tables BR/D/AC -> test IDs.

## 2026-12-18 (Phase 3A previous state)

### BUSINESS-SPEC v1.2

- Previous v1.2 content was superseded by v1.2-R1 restored baseline.

### TECHNICAL-DESIGN v1.0

- Previous v1.0 final-candidate superseded due to business-decision drift.

### ACCEPTANCE-TESTS v1.0

- Previous v1.0 superseded by v1.1 corrected mapping.
