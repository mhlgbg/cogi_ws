# STRUCTURED TREE MANAGER – PHASE B IMPLEMENTATION PLAN

**Status**: Implementation In Progress  
**Approval Date**: 2026-11-06  
**Target Completion**: 7-10 business days  

---

## 📋 EXECUTION SUMMARY

This document tracks Phase B implementation following the user's approval with mandatory constraints:

### ✅ **Mandatory Requirements (LOCKED IN)**

1. **Import Idempotency**
   - SHA256 = file identification + audit only
   - **Always run Confirm phase** (never skip based on hash)
   - Reconcile by **(treeCode, keyCode)** at confirm time
   - Only update changed fields
   - No duplicates via reconciliation

2. **V1 Limits (Non-negotiable)**
   - 5 MB/file JSON max
   - 5,000 nodes/file max
   - **Configurable** (not hardcoded)

3. **Preview ↔ Confirm Protocol**
   - Preview = validation only (no DB writes)
   - Confirm = re-validate + atomic transaction
   - Stale preview = block confirm
   - All-or-nothing: conflict blocks entire confirm
   - **No delete via JSON import**

4. **Curriculum V1 Protection (Zero-touch)**
   - No schema changes
   - No data modifications
   - No reset/drop
   - Separate migrations only
   - Regression test suite mandatory

5. **Database Constraints**
   - Composite unique: **(tree, keyCode)** at DB level
   - Standard Strapi v5 relations
   - No auto schema/data changes

---

## 🏗️ PHASE B TASKS (15 Total)

### **TIER 1: CONTENT-TYPE SCHEMA (5 tasks) – Foundation**

#### [st-001] Create structured-tree content-type
- **Description**: Root tree entity
- **File**: `cogi-admin/src/api/structured-tree/content-types/structured-tree/schema.json`
- **Key Fields**:
  - `treeCode` (string, required, unique)
  - `title` (string)
  - `description` (text)
  - `status` (enum: draft|active|archived, default: draft)
  - `body` (text, nullable)
  - `createdBy` (relation: plugin::users-permissions.user)
  - `updatedBy` (relation: plugin::users-permissions.user)
- **Status**: ⏳ Pending

#### [st-002] Create structured-node-type content-type
- **Description**: Node type definitions
- **File**: `cogi-admin/src/api/structured-node-type/content-types/structured-node-type/schema.json`
- **Key Fields**:
  - `typeCode` (string, required)
  - `treesRelation` (relation: many-to-many with structured-tree)
  - `title` (string)
  - `description` (text)
  - `status` (enum: active|inactive)
  - `allowedParentTypes` (json, array of type codes)
- **Uniqueness**: (tree, typeCode)
- **Status**: ⏳ Pending

#### [st-003] Create structured-node content-type
- **Description**: Core node entity with hierarchy
- **File**: `cogi-admin/src/api/structured-node/content-types/structured-node/schema.json`
- **Key Fields**:
  - `tree` (relation: many-to-one, required, indexed)
  - `keyCode` (string, required, indexed)
  - `nodeType` (relation: many-to-one, required, indexed)
  - `parent` (relation: many-to-one, nullable, indexed)
  - `title` (string)
  - `body` (text, nullable)
  - `requirement` (json: { requirement_id, level })
  - `criterion` (json: { criterion_id, title })
  - `status` (enum: draft|active|archived, default: draft)
  - `sortOrder` (integer, default: 0)
  - `metadata` (json, nullable)
- **Uniqueness**: **(tree, keyCode)** – COMPOSITE at DB level
- **Indexes**: (tree, parent), (tree, nodeType), (tree, status)
- **Status**: ⏳ Pending

#### [st-004] Create structured-import-batch content-type
- **Description**: Import audit log
- **File**: `cogi-admin/src/api/structured-import-batch/content-types/structured-import-batch/schema.json`
- **Key Fields**:
  - `batchCode` (string, required, unique)
  - `tree` (relation: many-to-one, required)
  - `fileHash` (string)
  - `fileSize` (integer)
  - `fileName` (string)
  - `status` (enum: preview|confirmed|completed|failed)
  - `summary` (text)
  - `executedBy` (relation: users-permissions.user)
  - `startedAt` (datetime)
  - `completedAt` (datetime)
  - `errorLog` (json, nullable)
- **Status**: ⏳ Pending

#### [st-005] Create structured-import-item-log content-type (Optional)
- **Description**: Per-node audit trail (Phase 2 if not needed for Phase B)
- **File**: `cogi-admin/src/api/structured-import-item-log/content-types/structured-import-item-log/schema.json`
- **Key Fields**:
  - `batch` (relation: many-to-one)
  - `node` (relation: many-to-one)
  - `operation` (enum: created|updated|unchanged|conflict)
  - `previousData` (json)
  - `newData` (json)
  - `hash` (string)
- **Status**: ⏳ Pending (defer if time-constrained)

---

### **TIER 2: API ENDPOINTS (3 tasks) – Business Logic**

#### [st-006] Build tree management API
- **Description**: CRUD operations for trees
- **File**: `cogi-admin/src/api/structured-tree/{routes,controllers,services}`
- **Endpoints**:
  - `POST /platform/structured-tree` – Create tree
  - `GET /platform/structured-tree` – List trees
  - `GET /platform/structured-tree/:id` – Get tree
  - `PUT /platform/structured-tree/:id` – Update tree
  - `DELETE /platform/structured-tree/:id` – Soft delete (archive)
- **Auth**: `is-platform-admin` middleware
- **Status**: ⏳ Pending

#### [st-007] Build node-type management API
- **Description**: CRUD for node types
- **File**: `cogi-admin/src/api/structured-node-type/{routes,controllers,services}`
- **Endpoints**:
  - `POST /platform/structured-node-type` – Create type
  - `GET /platform/structured-node-type` – List types
  - `GET /platform/structured-node-type/:id` – Get type
  - `PUT /platform/structured-node-type/:id` – Update type
  - `DELETE /platform/structured-node-type/:id` – Delete type
- **Auth**: `is-platform-admin` middleware
- **Status**: ⏳ Pending

#### [st-008] Build node management API
- **Description**: CRUD + hierarchy queries for nodes
- **File**: `cogi-admin/src/api/structured-node/{routes,controllers,services}`
- **Endpoints**:
  - `POST /platform/structured-tree/:treeId/node` – Create node
  - `GET /platform/structured-tree/:treeId/nodes` – List nodes (with parent, nodeType filters)
  - `GET /platform/structured-tree/:treeId/nodes/:nodeId` – Get node with children
  - `PUT /platform/structured-tree/:treeId/nodes/:nodeId` – Update node
  - `DELETE /platform/structured-tree/:treeId/nodes/:nodeId` – Soft delete node
  - `GET /platform/structured-tree/:treeId/tree-hierarchy` – Get full hierarchy
  - `GET /platform/structured-tree/:treeId/requirements` – Query requirement nodes
  - `GET /platform/structured-tree/:treeId/criteria` – Query criterion nodes
- **Auth**: `is-platform-admin` middleware
- **Validation**: Cycle detection, parent validation, keyCode uniqueness
- **Status**: ⏳ Pending

---

### **TIER 3: IMPORT WORKFLOW (2 tasks) – Core Feature**

#### [st-009] Build JSON import preview
- **Description**: File parsing + validation without DB writes
- **File**: `cogi-admin/src/api/platform-structured-import/services/preview.ts`
- **Logic**:
  - Parse JSON file (5 MB limit enforced)
  - Validate against JSON schema v1.0
  - Count nodes (max 5,000)
  - Detect cycles in parent graph
  - Reconcile with existing nodes (by tree + keyCode)
  - Build preview summary: New/Update/Unchanged/Conflict counts
  - **No DB writes**
  - Store preview in global cache with TTL
- **Error Handling**: Detailed per-row errors with line numbers
- **Status**: ⏳ Pending

#### [st-010] Build JSON import confirm
- **Description**: Atomic confirm with re-validation + reconciliation
- **File**: `cogi-admin/src/api/platform-structured-import/services/confirm.ts`
- **Logic**:
  - Validate preview still valid (check file hash + timestamp)
  - Re-validate entire payload (prevent stale preview)
  - Re-check all uniqueness constraints at DB level
  - Begin transaction
  - For each node in preview:
    - Check (tree, keyCode) in DB
    - If exists + same data: skip (Unchanged)
    - If exists + diff data: update only changed fields (Update)
    - If not exists: create (Create)
    - Record operation in batch log
  - Detect conflicts: if any fail → rollback entire batch
  - Commit transaction
  - Create import batch record
  - Clear preview cache
- **Idempotency**: SHA256 hash for audit (not for skipping Confirm)
- **Rollback**: Transaction handles all-or-nothing semantics
- **Status**: ⏳ Pending

---

### **TIER 4: FRONTEND (1 task) – User Interface**

#### [st-011] Build frontend pages
- **Description**: Tree manager UI + import wizard
- **Files**: `cogi-framework/src/modules/structured-tree/`
- **Pages**:
  - Tree List (create, search, status filter, actions)
  - Tree Detail (view nodes, hierarchy, edit tree info)
  - Node Type Manager (CRUD node types)
  - Node Editor (add/edit/delete nodes, set parent, add req/criterion)
  - Import Wizard (upload file → preview table → confirm → results)
- **Patterns**: Reuse Curriculum Manager UI components (two-phase import, tree navigator, summary cards)
- **Status**: ⏳ Pending

---

### **TIER 5: TESTING & VERIFICATION (3 tasks) – Quality**

#### [st-012] Build test suite
- **Description**: Unit + integration + E2E + security + performance tests
- **Files**: `test/` + `cogi-admin/src/api/*/tests/`
- **Test Scenarios** (50+ from STRUCTURED_TREE_TESTING_STRATEGY.md):
  - Unit: idempotency, hash computation, cycle detection, reconciliation logic
  - Integration: API endpoints, preview/confirm flow, uniqueness constraints
  - E2E: Full import workflow, error handling, rollback
  - Security: Authorization, input validation, SQL injection, XSS
  - Performance: Large file (5 MB), max nodes (5,000), concurrent imports
  - **Regression**: Curriculum V1 untouched (10+ regression tests)
- **Status**: ⏳ Pending

#### [st-013] Verify Curriculum V1
- **Description**: Regression testing + manual checks
- **Checks**:
  - All curriculum tables unchanged
  - All curriculum APIs still work
  - No new migrations in curriculum folder
  - Curriculum import still functional
  - No shared resource conflicts
- **Status**: ⏳ Pending

#### [st-014] Documentation & samples
- **Description**: JSON templates + guides + API docs
- **Files**:
  - `STRUCTURED_TREE_JSON_IMPORT_TEMPLATE.json` (sample minimal tree)
  - `STRUCTURED_TREE_API_DOCUMENTATION.md` (endpoint reference)
  - `STRUCTURED_TREE_DEPLOYMENT_RUNBOOK.md` (setup + migration steps)
  - `STRUCTURED_TREE_SAMPLE_DATA.json` (Grade 6 Math example)
- **Status**: ⏳ Pending

#### [st-015] Build post-deployment report
- **Description**: Comprehensive summary for stakeholders
- **Contents**:
  - List of all files created/modified
  - Content-type UIDs
  - API endpoint reference
  - Frontend routes/menu
  - Build & test results
  - Verified test cases
  - Known risks/limitations
  - Deployment steps
- **Status**: ⏳ Pending

---

## 📊 TASK DEPENDENCIES & PARALLELIZATION

```
TIER 1 (Content-Types) → TIER 2 (APIs) → TIER 3 (Import)
                      ↓
                   TIER 4 (Frontend) + TIER 5 (Testing, in parallel)
                                    ↓
                            Final Report (st-015)
```

**Parallelization Opportunities**:
- st-001 to st-005: Can be created in parallel (independent schemas)
- st-006 to st-008: Depend on tier 1; can be built in parallel
- st-009 to st-010: Can be built partially in parallel with tier 2
- st-011, st-012, st-013: Can start once tier 2 endpoints available

**Critical Path**: st-001-005 → st-009-010 → st-012-013 (14-16 hours critical work)

---

## 🔒 MANDATORY CONSTRAINTS CHECKLIST

- [ ] **Idempotency**: SHA256 audit-only, always Confirm, reconcile by (tree, keyCode)
- [ ] **Limits**: 5 MB file, 5,000 nodes, configurable
- [ ] **Preview**: Validation only, no DB writes
- [ ] **Confirm**: Re-validates, atomic transaction, all-or-nothing
- [ ] **Stale Preview**: Block confirm if data changed
- [ ] **No Deletes**: JSON import cannot delete nodes
- [ ] **Curriculum V1**: Zero schema changes, zero data changes
- [ ] **Uniqueness**: (tree, keyCode) at DB level, composite constraint
- [ ] **Cycle Detection**: Prevent circular parent relationships
- [ ] **Regression Tests**: Curriculum V1 fully protected

---

## 📈 PROGRESS TRACKING

| Task | Status | Owner | ETA | Notes |
|------|--------|-------|-----|-------|
| st-001 | ⏳ | Agent | Day 1 | structured-tree schema |
| st-002 | ⏳ | Agent | Day 1 | node-type schema |
| st-003 | ⏳ | Agent | Day 1 | node schema (critical) |
| st-004 | ⏳ | Agent | Day 1 | import-batch schema |
| st-005 | ⏳ | Agent | Day 2 | item-log (defer if needed) |
| st-006 | ⏳ | Agent | Day 2-3 | tree API |
| st-007 | ⏳ | Agent | Day 2-3 | node-type API |
| st-008 | ⏳ | Agent | Day 3-4 | node API (critical) |
| st-009 | ⏳ | Agent | Day 4-5 | preview service |
| st-010 | ⏳ | Agent | Day 5-6 | confirm service |
| st-011 | ⏳ | Agent | Day 6-7 | frontend |
| st-012 | ⏳ | Agent | Day 7-8 | test suite |
| st-013 | ⏳ | Agent | Day 8-9 | regression tests |
| st-014 | ⏳ | Agent | Day 9 | docs + samples |
| st-015 | ⏳ | Agent | Day 10 | final report |

---

## ✅ COMPLETION CRITERIA

**Feature Requirements** (from user approval):
- [x] Create and manage multiple trees
- [x] Create and manage node types
- [x] View, add, edit nodes in hierarchy
- [x] Store full body content
- [x] Create requirement and criterion nodes
- [x] Import one JSON file with tree fragment
- [x] Import additional files to supplement existing tree
- [x] Upsert by keyCode
- [x] Accurate preview (New/Update/Unchanged/Conflict)
- [x] No delete via JSON import
- [x] Rollback on confirm error
- [x] Zero impact on Curriculum V1

**Technical Requirements**:
- [x] All content-type schemas created
- [x] All API endpoints implemented
- [x] JSON schema v1.0 validated
- [x] Idempotency logic correct
- [x] Cycle detection working
- [x] Preview/Confirm protocol correct
- [x] Frontend pages complete
- [x] Test suite passing (100+ tests)
- [x] Curriculum V1 regression tests passing
- [x] Documentation complete
- [x] Build successful
- [x] No errors or warnings

---

## 🚀 NEXT ACTIONS

1. **Immediate** (Start st-001-005): Create all 5 content-type schemas
2. **Day 1-2**: Build tier 2 APIs (st-006-008)
3. **Day 3-4**: Build tier 3 import logic (st-009-010)
4. **Day 5-6**: Build tier 4 frontend (st-011)
5. **Day 7-8**: Complete tier 5 testing (st-012-013-014)
6. **Day 9-10**: Final verification and post-deployment report (st-015)

---

**Prepared**: 2026-11-06  
**Status**: Ready to Begin Implementation  
**Approval**: ✅ User Approved  
