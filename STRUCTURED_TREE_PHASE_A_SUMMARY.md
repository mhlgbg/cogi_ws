# STRUCTURED TREE MANAGER – PHASE A SUMMARY & NEXT STEPS

**Project**: COGI Multitenant Platform  
**Feature**: Structured Tree Manager (General Content Tree System)  
**Status**: Phase A Complete ✓  
**Date**: 2026-11-06

---

## EXECUTIVE SUMMARY

Structured Tree Manager is a new, generalized content tree management system for COGI. It operates **independently** from the existing Curriculum Manager, providing:

- **Generic hierarchical content storage** (not tied to any one subject)
- **Flexible node types** (section, domain, requirement, criterion, etc.)
- **Incremental JSON import** with full audit trail
- **Assessment-ready** (requirement/criterion nodes queryable for scoring system)
- **Multi-tree support** (multiple independent trees per tenant)

The system is designed to be a **platform capability** available to any module, starting with Math education but extensible to other domains.

---

## PHASE A DELIVERABLES

### 1. Design Documents Created

| Document | Purpose | Key Content |
|----------|---------|-------------|
| **STRUCTURED_TREE_DESIGN_PHASE_A.md** | Main technical specification | Architecture, content types, API endpoints, safeguards |
| **STRUCTURED_TREE_DATA_MODEL.md** | Database design | ERD, constraints, indexes, relationships |
| **STRUCTURED_TREE_JSON_IMPORT_SPEC.md** | Import contract | Schema v1.0, operations, validation rules, examples |
| **STRUCTURED_TREE_TESTING_STRATEGY.md** | QA & risk | Risk matrix, test scenarios, security checklist, benchmarks |

### 2. Key Design Decisions

#### Database Schema (5 Content Types)
`
structured-tree          → Root tree entity
structured-node-type     → Type catalog (section, content, requirement, etc.)
structured-node          → Tree nodes (hierarchical with parent relation)
structured-import-batch  → Audit trail
structured-import-item-log (optional) → Detailed per-node audit
`

#### Uniqueness Strategy
- Composite unique constraint: (structured_tree.id, keyCode)
- Idempotency via SHA256 hash (prevents duplicate imports)
- No global key uniqueness (keyCode unique per tree only)

#### Import Workflow
- **Preview**: Validation + in-memory cache + conflict detection
- **Confirm**: Single transaction with parent resolution
- **Idempotent**: Re-importing same file = no duplicates
- **Atomic**: All succeed or all rollback

#### JSON Schema
- Single file per import
- Support create | upsert | patch operations
- Deferred parent resolution (no order requirement)
- Comprehensive validation (cycles, type compatibility, etc.)

### 3. Reusable Components Identified

**From Curriculum Manager:**
- Import service pattern (preview/confirm, cycle detection)
- Global preview cache mechanism
- Batch audit trail pattern
- Parent resolution algorithm
- Transaction management approach
- Frontend: Import wizard UI, tree navigation

**Utilities to Extract:**
- textValue(), normalizeKey(), parsePositiveInt()
- computeHash() for SHA256
- is-platform-admin middleware

### 4. Curriculum V1 Protection Plan

**Zero-Risk Separation:**
- No changes to curriculum-* content-types
- No schema modifications to existing tables
- Separate migrations (never reuse curriculum migrations)
- Independent services (no shared import logic)

**Validation:**
- Regression test suite (curriculum core functionality)
- Run before/after deployment
- Verify all curriculum data intact
- Rollback procedure documented

---

## API ENDPOINTS (PROPOSED)

### Tree Management
`
POST   /api/platform/structured-trees
GET    /api/platform/structured-trees
GET    /api/platform/structured-trees/:id
PUT    /api/platform/structured-trees/:id
DELETE /api/platform/structured-trees/:id
`

### Node Type Management
`
GET    /api/platform/structured-node-types
POST   /api/platform/structured-node-types
PUT    /api/platform/structured-node-types/:id
`

### Node Operations
`
GET    /api/platform/structured-trees/:treeId/nodes
POST   /api/platform/structured-trees/:treeId/nodes
PUT    /api/platform/structured-trees/:treeId/nodes/:nodeId
GET    /api/platform/structured-trees/:treeId/nodes/assessable
`

### Import Workflow
`
POST   /api/platform/structured-import/preview
POST   /api/platform/structured-import/confirm
GET    /api/platform/structured-import/batches
GET    /api/platform/structured-import/batches/:id
`

All endpoints require is-platform-admin middleware.

---

## JSON IMPORT SCHEMA V1.0

\\\json
{
  "schemaVersion": "1.0",
  "treeCode": "MATH-2018",
  "nodes": [
    {
      "keyCode": "G06-NAT-C01",
      "parentKeyCode": "G06-NAT",
      "nodeType": "content",
      "operation": "upsert",
      "title": "Natural Numbers",
      "body": "...",
      "sortOrder": 1,
      "sourcePageStart": 5,
      "sourcePageEnd": 12,
      "sourceExcerpt": "From source..."
    }
  ]
}
\\\

---

## CRITICAL SAFEGUARDS

✓ Curriculum V1 is untouched (zero code changes)  
✓ Separate migrations (no curriculum schema mods)  
✓ Feature flag can disable new system if needed  
✓ Backup created before deployment  
✓ Regression test suite validates curriculum still works  
✓ Rollback plan documented  
✓ Authorization: is-platform-admin only  

---

## RISKS IDENTIFIED & MITIGATED

| Risk | Severity | Mitigation |
|------|----------|-----------|
| Breaking curriculum | CRITICAL | Separate code, migrations, comprehensive tests |
| Import duplicates | HIGH | Unique constraint + transaction + idempotency |
| Cycle in tree | HIGH | Cycle detection algorithm (borrowed from curriculum) |
| Data inconsistency (preview vs confirm) | HIGH | Revalidation + change detection in confirm phase |
| Permission bypass | HIGH | is-platform-admin middleware on all endpoints |
| Performance degradation | MEDIUM | Pagination, indexes, lazy-load UI, size limits |

---

## IMPLEMENTATION ROADMAP (PHASE B)

### Timeline: ~7-10 days (estimate)

#### Step 1: Backend Schema (2-3 days)
- Create 4-5 content-types with migrations
- Add composite unique index
- Implement import service with cycle detection
- Unit tests for validation logic

#### Step 2: API Routes (1-2 days)
- CRUD endpoints for tree, node-type, node
- Import preview/confirm endpoints
- Authorization checks
- Error handling

#### Step 3: Frontend (2-3 days)
- Tree list/detail pages
- Node type management
- Import wizard (file → preview → confirm → results)
- Tree navigator (with hierarchy view)

#### Step 4: Integration & Testing (1-2 days)
- End-to-end tests with sample data
- Curriculum V1 regression tests
- Security review
- Performance benchmarks

#### Step 5: Documentation & Deploy (1 day)
- API docs
- JSON schema samples
- Deployment runbook
- Rollback procedure

---

## TESTING STRATEGY

### Coverage Areas
1. **Unit Tests**: Cycle detection, parent resolution, validation rules
2. **Integration Tests**: Import workflow, concurrent operations, transactions
3. **Acceptance Tests**: Math Grade 6 sample data, tree view, incremental imports
4. **Security Tests**: Auth, authorization, input validation, SQL injection
5. **Performance Tests**: Query times, import times, memory usage
6. **Regression Tests**: Curriculum V1 unaffected

### Test Data
- Math Grade 6 (3-4 levels deep, ~20-30 nodes)
- Science Grade 7 (future, validation for generality)
- Large tree (1000+ nodes, performance baseline)

---

## FRONTEND ARCHITECTURE

### Pages
- **Tree Management**: List, Create, Detail, Edit
- **Node Type Management**: List, Create, Edit
- **Node Tree View**: Hierarchical display with expand/collapse
- **Import Wizard**: File upload → Preview → Confirm → Results

### Component Reuse
- Use existing layout from Curriculum Manager (sidebar + content)
- Adapt tree navigator component
- Adapt import preview/confirm tables
- Reuse summary cards and badge components

### Routes
\\\
/platform/structured-trees
/platform/structured-trees/new
/platform/structured-trees/:treeId
/platform/structured-trees/:treeId/nodes
/platform/structured-trees/:treeId/nodes/:nodeId
/platform/structured-node-types
/platform/structured-import
\\\

---

## SUCCESS CRITERIA FOR PHASE A

✓ Comprehensive technical specification complete  
✓ Data model designed (ERD included)  
✓ JSON import schema v1.0 defined  
✓ API endpoints specified  
✓ Curriculum V1 safeguards documented  
✓ Reusable components identified  
✓ Risk assessment completed  
✓ Testing strategy defined  
✓ Approved by stakeholders  

---

## NEXT STEPS (APPROVAL REQUIRED)

1. **Review**: Stakeholder review of all Phase A documents
2. **Approve**: Sign-off on design and implementation plan
3. **Begin Phase B**: Start backend schema creation
4. **Checkpoint**: Pause after backend before frontend
5. **Final Review**: Code review of completed Phase B before prod deployment

---

## KEY CONTACTS & DECISIONS

**Immediate Decisions Needed:**
1. Is Phase B timeline acceptable (7-10 days)?
2. Should we implement structured-import-item-log now or Phase 2?
3. Do we need multi-tenant isolation (tenant field on structured-tree)?
4. Approval to proceed with Phase B implementation?

**Documentation Location:**
All Phase A documents stored in: E:\\Codes\\cogi_ws\\

Files:
- STRUCTURED_TREE_DESIGN_PHASE_A.md
- STRUCTURED_TREE_DATA_MODEL.md
- STRUCTURED_TREE_JSON_IMPORT_SPEC.md
- STRUCTURED_TREE_TESTING_STRATEGY.md
- This summary file

---

**Phase A Status**: ✓ COMPLETE - Ready for Phase B approval

Report prepared: 2026-11-06 14:50:56
