# STRUCTURED TREE MANAGER – PHASE A TECHNICAL DESIGN REPORT

## 1. EXISTING CURRICULUM MANAGER OVERVIEW

The COGI project implements a sophisticated Platform Curriculum Management System with proven patterns for hierarchical data, import workflows, and data integrity.

### Core Content Types
- **curriculum**: Platform catalog (code, title, description, status)
- **curriculum-source-document**: Source docs (code, title, documentNumber, issuedDate, fileRef, checksum)
- **curriculum-source-location**: Location refs (startPage, endPage, locator, excerpt) → source-document
- **curriculum-section**: Hierarchical (parent self-relation, title, body richtext, sortOrder)
- **curriculum-import-batch**: Audit trail (status: preview|confirmed|completed|failed)
- **curriculum-import-mapping**: Mapping table (importKey → targetDocumentId, sourceHash for idempotency)

### Key Patterns
- Two-phase import: Preview (validation) → Confirm (transaction)
- Global in-memory preview cache for performance
- Idempotency via SHA256 sourceHash matching
- Cycle detection in parent graphs
- Transaction rollback on validation failure

## 2. PROPOSED SCHEMA FOR STRUCTURED TREE MANAGER

### Content Types to Create

**structured-tree** (collection-type)
- treeCode (string, unique, immutable)
- name (string, required)
- description (text)
- status (enum: draft|active|archived, default draft)
- sourceDocument (manyToOne → curriculum-source-document, optional, read-only reference)

**structured-node-type** (collection-type)
- typeCode (string, unique)
- name (string, required)
- description (text)
- icon (string)
- allowsChildren (boolean, default true)
- allowedChildTypes (json) - array of typeCode strings
- requiresBody (boolean, default false)
- isAssessable (boolean, default false) - marks assessable types
- sortOrder (integer)
- status (enum: active|archived)

**structured-node** (collection-type)
- tree (manyToOne → structured-tree, required)
- keyCode (string, required, immutable)
- nodeType (manyToOne → structured-node-type, required)
- parent (manyToOne → structured-node, self-relation, optional)
- title (string)
- body (richtext)
- sortOrder (integer, default 0)
- sourcePageStart, sourcePageEnd (integer)
- sourceExcerpt (text)
- metadata (json, optional for future use)
- status (enum: draft|active|archived)
- **UNIQUE**: Composite constraint on (tree.id, keyCode)

**structured-import-batch** (collection-type)
- batchCode (string, unique)
- tree (manyToOne → structured-tree)
- fileName (string)
- schemaVersion (string)
- status (enum: preview|confirmed|completed|failed)
- summary (text)
- statsNew, statsUpdate, statsUnchanged, statsConflict (integer)
- executedBy (manyToOne → user)
- startedAt, completedAt (datetime)
- fileHash (string)

### Uniqueness Strategy
- Composite database unique index: (structured_trees.id, keyCode)
- Idempotency: SHA256 hash of node JSON
- On upsert: if tree+keyCode exists, compare hash → unchanged, conflict, or update

## 3. JSON IMPORT SCHEMA (Version 1.0)

{
  "schemaVersion": "1.0",
  "treeCode": "MATH-2018",
  "nodes": [
    {
      "keyCode": "G06-NAT",
      "parentKeyCode": null,
      "nodeType": "grade",
      "operation": "upsert",
      "title": "Grade 6 - Natural Numbers",
      "sortOrder": 1
    },
    {
      "keyCode": "G06-NAT-C01",
      "parentKeyCode": "G06-NAT",
      "nodeType": "content",
      "operation": "upsert",
      "title": "Natural Numbers and Sets",
      "sortOrder": 1
    },
    {
      "keyCode": "G06-NAT-C01-R01",
      "parentKeyCode": "G06-NAT-C01",
      "nodeType": "requirement",
      "operation": "upsert",
      "body": "Use set terminology and notation...",
      "sortOrder": 1
    }
  ]
}

Operations: create (fail if exists), upsert (create or update), patch (update only)

## 4. API ENDPOINTS (Proposed)

### Tree Management  
POST   /api/platform/structured-trees
GET    /api/platform/structured-trees
GET    /api/platform/structured-trees/:id
PUT    /api/platform/structured-trees/:id
DELETE /api/platform/structured-trees/:id (soft delete)

### Node Type Management
GET    /api/platform/structured-node-types
POST   /api/platform/structured-node-types
PUT    /api/platform/structured-node-types/:id

### Node Operations
GET    /api/platform/structured-trees/:treeId/nodes
POST   /api/platform/structured-trees/:treeId/nodes
PUT    /api/platform/structured-trees/:treeId/nodes/:nodeId
GET    /api/platform/structured-trees/:treeId/nodes/assessable (filter by isAssessable)

### Import Workflow
POST   /api/platform/structured-import/preview
POST   /api/platform/structured-import/confirm
GET    /api/platform/structured-import/batches
GET    /api/platform/structured-import/batches/:id

## 5. REUSABLE COMPONENTS FROM CURRICULUM

### Backend Patterns
- Import service with preview/confirm separation
- Cycle detection algorithm
- Parent resolution with dependency ordering
- Global preview cache using globalThis
- Batch audit trail pattern
- Transaction management in confirm phase

### Frontend Patterns
- Two-phase import UI (upload → preview → confirm → results)
- Summary cards showing stats
- Table display with action badges
- Tree navigation component
- Tab-based organization

### Utilities (can extract)
- textValue(), normalizeKey(), parsePositiveInt()
- computeHash() for SHA256
- platformAdmin middleware and authorization

## 6. SAFEGUARDS FOR CURRICULUM V1

### Architectural Separation
- Zero changes to curriculum content-types or API
- No shared tables or foreign keys
- Separate migrations and services
- Completely independent import workflows

### Validation Checklist  
- Curriculum source-document schema unchanged
- Curriculum section hierarchy untouched
- Curriculum import-batch workflow functional
- No cascading effects on curriculum data
- Rollback plan if issues discovered

## 7. AUTHORIZATION & SECURITY

### Access Control
- Endpoint: auth: false, middlewares: ['global::is-platform-admin']
- Feature keys: structured-tree.manage, structured-node-type.manage, etc.
- Same pattern as existing curriculum endpoints

### Input Validation
- File size limit: 10 MB (match curriculum)
- Schema version check required
- All fields validated server-side
- No null overwrites unless explicit
- Atomic transactions with rollback

## 8. IMPLEMENTATION TIMELINE (Phase B)

### Backend (2-3 days)
- Create 4 content-types with schemas
- Implement structured-import service
- Cycle detection and parent resolution
- Transaction handling in confirm
- Unit tests

### API Routes (1-2 days)
- CRUD endpoints
- Import preview/confirm
- Authorization middleware
- Error handling

### Frontend (2-3 days)
- Tree list and detail pages
- Node type management
- Import wizard
- Component reuse from learning module

### Testing & Review (1-2 days)
- Integration tests
- Curriculum V1 regression tests  
- Security review
- Performance testing

## 9. KNOWN RISKS & MITIGATIONS

| Risk | Mitigation |
|------|-----------|
| Breaking curriculum | Separate schemas, migrations, and code |
| Import race condition | Unique constraint + transaction locking |
| Performance with large trees | Paginate queries, lazy-load UI, index keyCode |
| Schema evolution | Version in JSON schema, strict validation |
| Data loss during deploy | Test rollback, create backup |

## 10. SUCCESS CRITERIA

✓ Structured Tree Manager works independently of Curriculum
✓ JSON import v1.0 achieves idempotency  
✓ Cycle detection prevents invalid states
✓ Curriculum V1 unchanged and functional
✓ Code reuses proven patterns from curriculum
✓ Full audit trail in import-batch table
✓ Authorization aligned with platform admin
✓ Supports multiple independent trees

---

## PHASE A COMPLETE ✓

**Report Status**: Ready for stakeholder review and approval

**Next Step**: Phase B Implementation (after approval)
