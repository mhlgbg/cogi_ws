# STRUCTURED TREE MANAGER – RISK ASSESSMENT & TESTING STRATEGY

## 1. RISK IDENTIFICATION & MITIGATION

### Critical Risks (Must Mitigate)

#### R1: Breaking Existing Curriculum System
**Severity**: CRITICAL  
**Likelihood**: Medium (if code not carefully isolated)  
**Impact**: Data loss or functionality degradation for existing users

**Mitigation**
- Zero code changes to curriculum-* packages
- Separate migrations (never modify curriculum migrations)
- Feature flag if needed (disable Curriculum during rollout)
- Pre-deployment backup of curriculum tables
- Regression test suite for curriculum (Phase B)
- Rollback plan documented

**Testing**
- Run existing curriculum import tests before/after deployment
- Verify curriculum schema unchanged (schema inspection test)
- Data integrity test: curriculum data count before/after

#### R2: Import Race Condition Causing Duplicates
**Severity**: HIGH  
**Likelihood**: Medium (if concurrent imports not handled)  
**Impact**: Duplicate nodes despite unique constraint

**Mitigation**
- Composite unique constraint (tree, keyCode) at DB level
- Transaction isolation level (READ_COMMITTED or SERIALIZABLE)
- Sequential queue for imports to same tree (recommended Phase 1)
- Session cache prevents stale data between preview and confirm

**Testing**
- Unit test: Concurrent import simulation with mock DB
- Integration test: Two requests to confirm same node → only one succeeds
- Load test: Multiple imports to different trees → no interference
- Stress test: 100 rapid imports to same tree

#### R3: Cycle Detection Failure Allowing Infinite Loops
**Severity**: HIGH  
**Likelihood**: Low (if algorithm correct)  
**Impact**: Query hangs or stack overflow

**Mitigation**
- Implement cycle detection in validation (same as curriculum)
- Unit test with known cycle graphs
- Depth limit in recursive queries (MAX_TREE_DEPTH = 1000)

**Testing**
- Unit test: Direct cycle (A → B → A)
- Unit test: Indirect cycle (A → B → C → A)
- Unit test: Self-cycle (A → A)
- Performance test: Deep tree (1000 levels) query time

#### R4: Data Consistency Between Preview & Confirm
**Severity**: HIGH  
**Likelihood**: Medium (if data can change between phases)  
**Impact**: Confirm creates unexpected state

**Mitigation**
- Revalidate all data in Confirm phase
- Check if parent still exists before insert
- Detect hash mismatch between preview and actual data
- Abort if discrepancy found

**Testing**
- Test scenario: Preview succeeds, parent deleted, Confirm → error
- Test scenario: Preview shows 10 new, item manually created → Confirm detects (unchanged)
- Test scenario: Data modified in DB between preview/confirm → abort

### High Risks (Important)

#### R5: Permission Bypass in API Endpoints
**Severity**: HIGH  
**Likelihood**: Low (if middleware applied)  
**Impact**: Tenant users modify platform data

**Mitigation**
- is-platform-admin middleware on all endpoints
- Feature keys for fine-grained control
- Code review of all auth checks

**Testing**
- Security test: Anonymous user → 401 Unauthorized
- Security test: Tenant user → 403 Forbidden
- Security test: Platform admin → 200 OK

#### R6: Large File Processing Hangs
**Severity**: HIGH  
**Likelihood**: Low (if limits enforced)  
**Impact**: Server becomes unresponsive

**Mitigation**
- File size limit: 10 MB
- Node count limit: 50,000 per file
- Preview/Confirm timeout: 5/10 minutes
- Streaming JSON parser (if file very large)

**Testing**
- Test: 10 MB file → preview within 5 sec
- Test: 50,000 nodes → confirm within 10 sec
- Test: 11 MB file → reject with 413 Payload Too Large
- Test: 51,000 nodes → reject with error

#### R7: Memory Leak in Global Preview Cache
**Severity**: MEDIUM  
**Likelihood**: Low (if cache cleared)  
**Impact**: Server memory exhaustion over time

**Mitigation**
- Clear preview cache after confirm or 24h timeout
- Limit cache entry size (max 100 MB per batch)
- Monitor cache usage

**Testing**
- Test: 100 previews in sequence → memory stable
- Test: Cache cleanup after confirm
- Test: Stale cache entries removed after 24h

### Medium Risks (Address)

#### R8: Slow Tree Query on Large Trees
**Severity**: MEDIUM  
**Likelihood**: Medium (depends on tree size)  
**Impact**: UI sluggish for trees >10,000 nodes

**Mitigation**
- Pagination in list queries (default 50 items)
- Lazy-load tree view (fetch level-by-level)
- Indexes on (tree, keyCode), (tree, parent), (tree, nodeType)
- Query optimization (select specific fields)

**Testing**
- Performance test: List 10,000 nodes → <500ms with pagination
- Performance test: Tree view expand → <200ms per level
- Performance test: Filter by nodeType → <300ms

#### R9: Invalid Node Type Configuration
**Severity**: MEDIUM  
**Likelihood**: Low (if UI validation good)  
**Impact**: Trees with invalid structure

**Mitigation**
- Validation UI for node type creation
- Check allowedChildTypes JSON format
- Warn on unreachable type combinations
- Admin review before activation

**Testing**
- Test: Create nodeType with invalid allowedChildTypes JSON → error
- Test: Create node with incompatible parent type → validation error
- Test: Circular type relationships (A allows B, B allows A) → allowed but document

### Low Risks (Monitor)

#### R10: Field Update Surprises
**Severity**: LOW  
**Likelihood**: Low (if rules documented)  
**Impact**: Unexpected data changes

**Mitigation**
- Document update rules clearly in API docs
- Test unspecified fields are not nullified
- Predictable behavior (only listed fields change)

**Testing**
- Test: Update title only → other fields unchanged
- Test: Update sortOrder → parent/nodeType unchanged
- Test: Omit optional field → existing value preserved

#### R11: Schema Evolution Breaking Imports
**Severity**: LOW  
**Likelihood**: Low (if versioning enforced)  
**Impact**: Old files can't import after schema change

**Mitigation**
- Version JSON schema (1.0, 1.1, etc.)
- Maintain multiple schema validators
- Document breaking changes in CHANGELOG

**Testing**
- Test: Version 1.0 import → accepted
- Test: Version 0.9 import → rejected
- Test: Future version handling → documented

---

## 2. CURRICULUM V1 REGRESSION TEST SUITE

Run before and after Phase B deployment.

### Test Set: Curriculum Core Functionality

\\\
describe('Curriculum V1 Regression Tests', () => {
  // Setup: Ensure curriculum tables exist and have baseline data
  
  describe('Source Document Management', () => {
    test('Create curriculum-source-document', async () => {
      const doc = await createSourceDocument({
        code: 'GDPT-2018',
        title: 'Curriculum GDPT 2018',
      })
      expect(doc.id).toBeDefined()
      expect(doc.code).toBe('GDPT-2018')
    })
    
    test('Retrieve curriculum-source-document by code', async () => {
      const doc = await findSourceDocumentByCode('GDPT-2018')
      expect(doc).toBeDefined()
    })
    
    test('List curriculum-source-documents', async () => {
      const docs = await listSourceDocuments({ status: 'active' })
      expect(Array.isArray(docs)).toBe(true)
    })
  })
  
  describe('Section Hierarchy', () => {
    test('Create root curriculum-section', async () => {
      const section = await createSection({
        sourceDocument: docId,
        title: 'Chapter 1',
        sectionType: 'chapter',
      })
      expect(section.id).toBeDefined()
      expect(section.parent).toBeNull()
    })
    
    test('Create subsection with parent', async () => {
      const subsection = await createSection({
        sourceDocument: docId,
        parent: chapterId,
        title: 'Section 1.1',
        sectionType: 'section',
      })
      expect(subsection.parent.id).toBe(chapterId)
    })
    
    test('Query section with parent relation', async () => {
      const section = await getSectionDetail(sectionId, {
        populate: { parent: { fields: ['id', 'title'] } }
      })
      expect(section.parent).toBeDefined()
    })
  })
  
  describe('Import Batch Workflow', () => {
    test('Create curriculum-import-batch with preview status', async () => {
      const batch = await createImportBatch({
        sourceDocument: docId,
        batchCode: 'BATCH-001',
        status: 'preview',
      })
      expect(batch.status).toBe('preview')
    })
    
    test('Update batch to confirmed', async () => {
      const batch = await updateBatch(batchId, { status: 'confirmed' })
      expect(batch.status).toBe('confirmed')
      expect(batch.completedAt).toBeDefined()
    })
  })
  
  describe('Import Mapping Idempotency', () => {
    test('Create curriculum-import-mapping', async () => {
      const mapping = await createMapping({
        sourceDocument: docId,
        entityType: 'section',
        importKey: 'SECTION-001',
        targetDocumentId: '123',
        sourceHash: 'abc123...',
      })
      expect(mapping.id).toBeDefined()
    })
    
    test('Update mapping on reimport (same hash)', async () => {
      const before = await getMapping(mappingId)
      const updated = await upsertMapping({...before, lastImportedAt: new Date()})
      expect(updated.id).toBe(before.id)
    })
  })
  
  describe('Import Service', () => {
    test('Preview curriculum import returns structure', async () => {
      const result = await previewCurriculumImport(someFile)
      expect(result).toHaveProperty('sections')
      expect(result).toHaveProperty('conflicts')
      expect(result).toHaveProperty('canConfirm')
    })
    
    test('Confirm curriculum import persists data', async () => {
      const result = await confirmCurriculumImport(batchId)
      expect(result.status).toBe('completed')
      const batch = await getBatch(batchId)
      expect(batch.completedAt).toBeDefined()
    })
  })
  
  describe('Data Integrity', () => {
    test('No orphaned curriculum-sections after parent delete', async () => {
      const childCount = await countSectionsByParent(parentId)
      expect(childCount).toBe(0)
    })
    
    test('curriculum-source-location references valid section', async () => {
      const locations = await listLocations({ sourceDocument: docId })
      for (const loc of locations) {
        const section = await getSection(loc.section.id)
        expect(section).toBeDefined()
      }
    })
  })
})
\\\

---

## 3. STRUCTURED TREE MANAGER ACCEPTANCE TESTS

After Phase B implementation.

### Test Dataset: Math Grade 6

\\\json
{
  "schemaVersion": "1.0",
  "treeCode": "MATH-2018-G6",
  "nodes": [
    {
      "keyCode": "G6",
      "nodeType": "grade",
      "title": "Grade 6",
      "sortOrder": 1
    },
    {
      "keyCode": "G6-NAT",
      "parentKeyCode": "G6",
      "nodeType": "domain",
      "title": "Natural Numbers",
      "sortOrder": 1
    },
    {
      "keyCode": "G6-NAT-C01",
      "parentKeyCode": "G6-NAT",
      "nodeType": "content",
      "title": "Sets and Set Notation",
      "sortOrder": 1
    },
    {
      "keyCode": "G6-NAT-C01-R01",
      "parentKeyCode": "G6-NAT-C01",
      "nodeType": "requirement",
      "body": "Understand set membership",
      "sortOrder": 1,
      "operation": "upsert"
    }
  ]
}
\\\

### Test Scenarios

\\\
describe('Structured Tree Manager Acceptance', () => {
  describe('Tree Creation & Management', () => {
    test('Create tree with treeCode MATH-2018', async () => {
      const tree = await createTree({
        treeCode: 'MATH-2018',
        name: 'Math Curriculum 2018',
      })
      expect(tree.treeCode).toBe('MATH-2018')
    })
  })
  
  describe('Import Math Grade 6', () => {
    test('Preview import → 4 nodes (1 new, 3 new)', async () => {
      const preview = await previewImport(mathG6Json, treeId)
      expect(preview.summary.new).toBe(4)
      expect(preview.canConfirm).toBe(true)
    })
    
    test('Confirm import → all nodes created', async () => {
      const result = await confirmImport(preview.batchId)
      expect(result.status).toBe('confirmed')
      const nodes = await listNodes(treeId)
      expect(nodes.length).toBe(4)
    })
  })
  
  describe('Tree View & Navigation', () => {
    test('Fetch tree hierarchy', async () => {
      const hierarchy = await getTreeHierarchy(treeId)
      expect(hierarchy.children).toHaveLength(1) // G6
      expect(hierarchy.children[0].children).toHaveLength(1) // G6-NAT
    })
    
    test('Lazy-load tree level', async () => {
      const level1 = await getChildren(treeId, null) // roots
      expect(level1).toHaveLength(1)
      
      const level2 = await getChildren(treeId, level1[0].id)
      expect(level2).toHaveLength(1) // G6-NAT
    })
  })
  
  describe('Assessable Nodes Query', () => {
    test('Query assessable types (requirement/criterion)', async () => {
      const assessable = await queryAssessableNodes(treeId)
      expect(assessable).toContainEqual(
        expect.objectContaining({ nodeType: 'requirement' })
      )
    })
  })
  
  describe('Incremental Imports', () => {
    test('First import: structure', async () => {
      const result = await confirmImport(await previewImport(file1, treeId))
      expect(result.summary.new).toBe(3)
    })
    
    test('Second import: add content to existing domain', async () => {
      const file2 = { treeCode, nodes: [/* new content nodes */] }
      const preview = await previewImport(file2, treeId)
      expect(preview.summary.new).toBe(2)
      expect(preview.summary.unchanged).toBe(1) // domain exists
    })
  })
  
  describe('Idempotency', () => {
    test('Re-import same file → all unchanged', async () => {
      const preview = await previewImport(mathG6Json, treeId)
      expect(preview.summary.unchanged).toBe(4)
      expect(preview.summary.new).toBe(0)
    })
  })
  
  describe('Conflict Handling', () => {
    test('Create-operation on existing node → conflict', async () => {
      const badFile = {
        treeCode,
        nodes: [{
          keyCode: 'G6',
          operation: 'create', // should be upsert
          nodeType: 'grade',
        }]
      }
      const preview = await previewImport(badFile, treeId)
      expect(preview.summary.conflicts).toBe(1)
      expect(preview.canConfirm).toBe(false)
    })
  })
  
  describe('Curriculum V1 Still Works', () => {
    test('Curriculum import unaffected', async () => {
      const currResult = await testCurriculumImport(curriculumFile)
      expect(currResult.success).toBe(true)
    })
  })
})
\\\

---

## 4. SECURITY TEST CHECKLIST

- [ ] Anonymous user cannot access tree endpoints → 401
- [ ] Tenant user cannot access tree endpoints → 403
- [ ] Platform admin can access all tree endpoints → 200
- [ ] File size limit enforced (>10 MB rejected) → 413
- [ ] Invalid JSON rejected → 400
- [ ] SQL injection in keyCode → rejected (parameterized)
- [ ] XSS in title/body → sanitized on output
- [ ] CSRF tokens required on mutation endpoints
- [ ] Rate limiting on import endpoints (prevent DoS)
- [ ] No access to other tree's nodes via API
- [ ] No privilege escalation from import data
- [ ] Audit log records who performed import

---

## 5. PERFORMANCE BENCHMARKS

Target performance (P95):

| Operation | Target | Notes |
|-----------|--------|-------|
| Create tree | <100ms | Simple CRUD |
| List trees (100 items) | <200ms | With pagination |
| Preview import (1000 nodes) | <2s | JSON parse + validation |
| Confirm import (1000 nodes) | <5s | Transaction commit |
| Get tree hierarchy (5 levels) | <500ms | Recursive query or cache |
| List assessable nodes (1000 total) | <300ms | Type filter query |
| Update node | <100ms | Standard CRUD |

---

## 6. DEPLOYMENT CHECKLIST

- [ ] All unit tests pass (>90% coverage)
- [ ] All integration tests pass
- [ ] Security tests pass
- [ ] Performance benchmarks met
- [ ] Curriculum V1 regression tests pass
- [ ] Database migrations tested on staging
- [ ] Rollback plan documented and tested
- [ ] Backup created before deployment
- [ ] API documentation updated
- [ ] Frontend ready for deployment
- [ ] Monitor alert configured (error rate, response time)
- [ ] Announce feature to users
- [ ] Support team trained
