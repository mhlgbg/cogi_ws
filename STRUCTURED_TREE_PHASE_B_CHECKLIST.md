# STRUCTURED TREE MANAGER – PHASE A → PHASE B TRANSITION CHECKLIST

## Pre-Approval Review Checklist (Use This Before Phase B)

### Architecture Review
- [ ] Review STRUCTURED_TREE_DESIGN_PHASE_A.md § 2.1 (Content-Types)
  - [ ] 5 content-types make sense for the use case
  - [ ] Field definitions are clear and appropriate
  - [ ] Relations between entities are correct

- [ ] Review STRUCTURED_TREE_DATA_MODEL.md (ERD & Relationships)
  - [ ] Entity Relationship Diagram is understandable
  - [ ] All relationships are documented
  - [ ] Constraints are clearly defined
  - [ ] Performance indexes identified

- [ ] Review authorization approach
  - [ ] is-platform-admin middleware appropriate
  - [ ] No permission gaps or over-permissions
  - [ ] Multi-tenant isolation strategy if needed

### JSON Import Specification Review
- [ ] Review STRUCTURED_TREE_JSON_IMPORT_SPEC.md § 2 (Schema)
  - [ ] JSON structure is clear and well-documented
  - [ ] Examples provided are realistic
  - [ ] Schema versioning approach makes sense
  - [ ] Backward compatibility plan is acceptable

- [ ] Review operations support
  - [ ] create|upsert|patch operations cover all needs
  - [ ] No required operations are missing
  - [ ] Update rules (immutable fields, partial updates) are correct

- [ ] Review import workflow
  - [ ] Preview phase has all necessary validation
  - [ ] Confirm phase appropriately uses transactions
  - [ ] Error handling and conflict reporting is adequate
  - [ ] Idempotency strategy (via SHA256 hash) is sound

### Risk & Mitigation Review
- [ ] Review STRUCTURED_TREE_TESTING_STRATEGY.md § 1 (Risks)
  - [ ] All critical risks identified
  - [ ] Mitigations are concrete and testable
  - [ ] No gaps in risk coverage
  - [ ] Curriculum V1 protection adequate

- [ ] Review Curriculum V1 regression testing
  - [ ] Test cases cover all Curriculum functions
  - [ ] Rollback procedure is documented
  - [ ] Pre- and post-deployment checks defined

### Timeline & Resources Review
- [ ] Is 7-10 day estimate for Phase B acceptable?
  - [ ] Backend team available (2-3 days)
  - [ ] Frontend team available (2-3 days)
  - [ ] QA team available (1-2 days)
  - [ ] Buffer time included for issues

- [ ] Are dependencies clear?
  - [ ] Backend can start independently
  - [ ] Frontend can start after JSON schema frozen (it is, v1.0)
  - [ ] QA has test data and scenarios

### Scope Clarification Questions
- [ ] Should structured-import-item-log be implemented in Phase B?
  - [ ] Yes → Include in schema
  - [ ] No → Phase 2 feature

- [ ] Do we need multi-tenant isolation?
  - [ ] Yes → Add tenant relation to structured-tree
  - [ ] No → Platform-wide only

- [ ] Any other Phase 2 features to exclude from Phase B?
  - [ ] Confirm scope is Phase B only
  - [ ] Document Phase C plans if any

---

## Phase B Go/No-Go Decision

### Must Have (Phase B Blockers)
- [ ] Curriculum V1 safeguards approved
- [ ] JSON schema v1.0 approved
- [ ] Risk mitigations approved
- [ ] Timeline and resources committed
- [ ] Scope finalized (Phase 2 features excluded)

### Nice to Have (Phase B+)
- [ ] detailed import-item-log per-node audit trail
- [ ] Multi-tenant isolation if not needed immediately
- [ ] Advanced performance optimization (beyond Phase B targets)

### Go/No-Go Decision
- [ ] **GO** → All must-haves approved, proceed to Phase B
- [ ] **NO-GO** → Issues remaining, document and resolve before proceeding

---

## Phase B Kick-Off Checklist

### Day 1: Environment & Planning
- [ ] Create Phase B implementation branch/workspace
- [ ] Copy all Phase A docs to project wiki/documentation
- [ ] Assign team members to 5-step pipeline
- [ ] Create Jira/GitHub issues for each step
- [ ] Set up daily standup (15 min)

### Step 1: Backend Schema (2-3 days)
- [ ] Create 5 content-type schema files
  - [ ] structured-tree
  - [ ] structured-node-type
  - [ ] structured-node
  - [ ] structured-import-batch
  - [ ] structured-import-item-log (if included)

- [ ] Implement Strapi services
  - [ ] structured-import preview service
  - [ ] structured-import confirm service
  - [ ] Validation & cycle detection service
  - [ ] Parent resolution service

- [ ] Add database features
  - [ ] Composite unique index (tree, keyCode)
  - [ ] Performance indexes on relationships
  - [ ] Transaction support in confirm

- [ ] Write unit tests
  - [ ] Cycle detection tests
  - [ ] Parent resolution tests
  - [ ] Validation tests
  - [ ] Idempotency tests

### Step 2: API Routes (1-2 days)
- [ ] Create controllers
  - [ ] TreeController (CRUD)
  - [ ] NodeTypeController (CRUD)
  - [ ] NodeController (CRUD + query assessable)
  - [ ] ImportController (preview, confirm, batch history)

- [ ] Define routes
  - [ ] Tree management routes (15 endpoints listed in design)
  - [ ] Import workflow routes
  - [ ] Authorization middleware on all routes

- [ ] Implement error handling
  - [ ] Validation error responses
  - [ ] Authorization error responses
  - [ ] Business logic error responses
  - [ ] Transaction rollback error messages

### Step 3: Frontend (2-3 days)
- [ ] Create pages
  - [ ] Tree list page
  - [ ] Tree detail page
  - [ ] Node type management page
  - [ ] Node tree view component

- [ ] Build import wizard
  - [ ] File upload step
  - [ ] Preview step (display preview data)
  - [ ] Confirm step (show summary, execute confirm)
  - [ ] Results step (show created/updated/conflicts)

- [ ] Component reuse
  - [ ] Adapt tree navigator from Curriculum
  - [ ] Adapt import preview tables
  - [ ] Reuse summary cards & badges
  - [ ] Integrate existing auth patterns

### Step 4: Integration & Testing (1-2 days)
- [ ] Write end-to-end tests
  - [ ] Create tree → import Math Grade 6 → verify tree structure
  - [ ] Verify idempotency (re-import same file)
  - [ ] Test conflict handling
  - [ ] Test query assessable nodes

- [ ] Curriculum V1 regression tests
  - [ ] Run all Curriculum tests (should all pass)
  - [ ] Verify no data changes
  - [ ] Verify import workflow unchanged

- [ ] Security tests
  - [ ] Authentication tests (401 without auth)
  - [ ] Authorization tests (403 for non-admin)
  - [ ] Input validation tests (XSS, SQL injection)
  - [ ] File size limit tests

- [ ] Performance tests
  - [ ] Query time benchmarks (see targets in TESTING_STRATEGY.md)
  - [ ] Import time benchmarks
  - [ ] Large tree performance (1000+ nodes)
  - [ ] Concurrent import behavior

### Step 5: Documentation & Deploy (1 day)
- [ ] Write API documentation
  - [ ] Endpoint reference with examples
  - [ ] Request/response schemas
  - [ ] Error codes and responses
  - [ ] Authentication & authorization info

- [ ] Create sample files
  - [ ] Sample Math Grade 6 import JSON
  - [ ] Sample import with conflicts
  - [ ] Template for other subjects

- [ ] Deployment documentation
  - [ ] Database migration procedure
  - [ ] Migration rollback procedure
  - [ ] Pre-deployment checklist
  - [ ] Post-deployment verification

- [ ] Training & handoff
  - [ ] Walk through features with stakeholders
  - [ ] Document known limitations
  - [ ] Create user guide (if needed)

---

## Success Criteria (Phase B Exit Criteria)

All of the following must be met before Phase B is considered complete:

### Functionality
- [ ] All 5 content-types created and working
- [ ] All 15+ API endpoints functional
- [ ] Import preview/confirm workflow complete
- [ ] Tree navigation UI working
- [ ] Node type management working

### Quality Assurance
- [ ] Unit tests: >80% coverage
- [ ] Integration tests: All E2E scenarios passing
- [ ] Curriculum V1 regression: All tests passing
- [ ] Security tests: All tests passing
- [ ] Performance benchmarks: All targets met
- [ ] No critical bugs in backlog

### Documentation
- [ ] API documentation complete
- [ ] Sample import files provided
- [ ] Deployment runbook complete
- [ ] User guide (if needed)
- [ ] Code comments for complex logic

### Curriculum V1 Protection
- [ ] Zero changes to curriculum tables
- [ ] Zero changes to curriculum API
- [ ] Curriculum regression tests all passing
- [ ] Rollback procedure tested and working

### Approval
- [ ] Code review completed
- [ ] QA sign-off obtained
- [ ] Curriculum V1 owner sign-off
- [ ] Security review completed
- [ ] Ready for production deployment

---

## Known Assumptions (Verify These)

- [ ] Strapi v5 is the backend framework (confirmed from codebase)
- [ ] is-platform-admin middleware exists (confirmed from codebase)
- [ ] React + Vite is frontend stack (confirmed from codebase)
- [ ] PostgreSQL is database (assumed)
- [ ] Single-server deployment (not distributed)
- [ ] Synchronous import (not async/queue-based)

---

## Post-Phase B Considerations (Phase C & Beyond)

These are intentionally excluded from Phase B but planned for later:

- [ ] Multi-file atomic imports
- [ ] Assessment scoring system integration
- [ ] AI-assisted content suggestions
- [ ] Advanced analytics on usage patterns
- [ ] Internationalization (i18n) support
- [ ] Custom node types via UI (currently static)

---

## Document References

When questions arise during Phase B:

| Question | Reference |
|----------|-----------|
| "Why this field?" | STRUCTURED_TREE_DATA_MODEL.md |
| "How does import work?" | STRUCTURED_TREE_JSON_IMPORT_SPEC.md |
| "What API endpoint?" | STRUCTURED_TREE_DESIGN_PHASE_A.md § 3 |
| "How to test?" | STRUCTURED_TREE_TESTING_STRATEGY.md § 3 |
| "Timeline question?" | STRUCTURED_TREE_PHASE_A_SUMMARY.md |
| "Which doc to read?" | STRUCTURED_TREE_DOCUMENT_INDEX.md |

---

## Sign-Off

| Role | Name | Date | Approval |
|------|------|------|----------|
| Product Owner | _____ | _____ | ☐ |
| Tech Lead | _____ | _____ | ☐ |
| QA Lead | _____ | _____ | ☐ |
| Security Lead | _____ | _____ | ☐ |

---

**Phase A**: COMPLETE ✓  
**Phase B**: PENDING APPROVAL  
**Status**: Ready to begin when all approvals obtained
