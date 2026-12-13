# STRUCTURED TREE MANAGER – JSON IMPORT SPECIFICATION V1.0

## Overview

This document defines the contract for importing structured tree data via JSON files.

### Design Principles
- Schema versioning for forward compatibility
- Single file import per execution
- Idempotent operations (same file twice = no duplicates)
- Deferred parent resolution (no order requirement)
- Transaction atomicity (all succeed or all rollback)

## Schema Definition

### Root Structure

\\\json
{
  "schemaVersion": "1.0",
  "treeCode": "MATH-2018",
  "nodes": [
    { ... }
  ]
}
\\\

### Field Reference

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| schemaVersion | string | Yes | Fixed value "1.0" for Phase 1 |
| treeCode | string | Yes | Target tree identifier; must exist or error |
| nodes | array | Yes | Array of node objects to import (min 1) |

### Node Object Structure

\\\json
{
  "keyCode": "G06-NAT-C01",
  "parentKeyCode": "G06-NAT",
  "nodeType": "content",
  "operation": "upsert",
  "title": "Natural Numbers and Sets",
  "body": "...",
  "sortOrder": 1,
  "sourcePageStart": 5,
  "sourcePageEnd": 12,
  "sourceExcerpt": "From page 5-12: ...",
  "metadata": {}
}
\\\

### Node Field Reference

| Field | Type | Required | Constraints | Notes |
|-------|------|----------|-------------|-------|
| keyCode | string | Yes | Immutable, unique per tree | Must be a stable identifier |
| parentKeyCode | string | No | Must exist in DB or in same file | null = root node |
| nodeType | string | Yes | Must exist and be active | References structured-node-type.typeCode |
| operation | enum | Yes | create \| upsert \| patch | See operations below |
| title | string | No | Max 255 chars | Optional; required for some nodeTypes |
| body | string | No | Markdown/HTML-like text | Optional; only if nodeType.requiresBody = false |
| sortOrder | integer | No | Default 0 | For UI ordering within parent |
| sourcePageStart | integer | No | Positive integer | For source document reference |
| sourcePageEnd | integer | No | >= sourcePageStart | Optional |
| sourceExcerpt | string | No | Plain text | Quote from source document |
| metadata | object | No | JSON object | Reserved for future use |

## Operations

### create
- **Effect**: Create node; fail if keyCode + tree already exists
- **When to use**: First import of a new node
- **Conflict**: If node exists → ERROR, block entire batch

### upsert  
- **Effect**: Create if missing; update if exists and fields differ
- **When to use**: Standard operation; supports re-import of same file
- **Idempotency**: Based on SHA256 hash of node JSON
- **Result**: new | update | unchanged

### patch
- **Effect**: Update only if node exists; fail if missing
- **When to use**: Correcting existing nodes
- **Conflict**: If node missing → ERROR, block entire batch

## Import Processing Rules

### Phase 1: Validation (Preview)

1. **Schema Check**
   - Verify schemaVersion = "1.0"
   - Verify treeCode exists and is active
   - Verify all required fields present per operation type

2. **Field Validation**
   - keyCode: non-empty string, no leading/trailing spaces
   - parentKeyCode: if specified, must resolve
   - nodeType: must exist in structured-node-type and be active
   - operation: must be one of create|upsert|patch
   - sortOrder: integer ≥ 0
   - sourcePageStart/End: positive integers or null

3. **Business Logic Validation**
   - Node type compatibility: check allowedChildTypes
   - Parent must exist in target tree
   - Detect cycles in parent graph
   - Check duplicate keyCode within same file

4. **Duplicate Detection**
   - If keyCode + tree exists in DB:
     - For create: CONFLICT (keyCode already exists)
     - For upsert: Compare sourceHash → new|update|unchanged
     - For patch: Must exist (same as upsert behavior)

5. **Result Classification**
   - **New**: Operation = create AND keyCode+tree not in DB
   - **Update**: Operation = upsert AND keyCode+tree in DB AND data differs
   - **Unchanged**: Operation = upsert AND keyCode+tree in DB AND data identical
   - **Conflict**: Operation = create AND keyCode+tree exists; OR missing parent; OR cycle

### Phase 2: Confirm (Transaction)

1. **Validation Replay**
   - Revalidate everything from Phase 1
   - Detect changes to DB since preview (e.g., parent deleted)
   - If changes detected → Abort with error "Data changed since preview"

2. **Dependency Resolution**
   - Build graph of parent relationships
   - Order nodes by dependency (parents first)
   - Process in dependency order within transaction

3. **Execution**
   - Within single transaction:
     - Insert new nodes
     - Update changed nodes
     - Skip unchanged nodes
   - On any error: ROLLBACK all changes

4. **Atomic Result**
   - Transaction succeeds: Update structured-import-batch.status = "confirmed"
   - Transaction fails: Set status = "failed", record errors in summary

## Preview Response Format

\\\json
{
  "batchId": "BATCH-20260911-001",
  "status": "preview",
  "treeCode": "MATH-2018",
  "schemaVersion": "1.0",
  "fileHash": "sha256...",
  "totalNodes": 25,
  "summary": {
    "new": 10,
    "update": 5,
    "unchanged": 10,
    "conflicts": 0
  },
  "conflicts": [
    {
      "keyCode": "G06-NAT-C01",
      "error": "keyCode already exists and operation is 'create'",
      "suggestion": "Change operation to 'upsert'"
    }
  ],
  "preview": [
    {
      "keyCode": "G06-NAT",
      "parentKeyCode": null,
      "nodeType": "grade",
      "operation": "upsert",
      "action": "new",
      "title": "Grade 6",
      "parent": null
    },
    {
      "keyCode": "G06-NAT-C01",
      "parentKeyCode": "G06-NAT",
      "nodeType": "content",
      "operation": "upsert",
      "action": "update",
      "title": "Natural Numbers",
      "parent": { "id": 123, "title": "Grade 6" },
      "changes": {
        "title": {
          "old": "Numbers",
          "new": "Natural Numbers"
        },
        "sortOrder": {
          "old": 0,
          "new": 1
        }
      }
    }
  ],
  "canConfirm": false
}
\\\

**Note**: If canConfirm = false (conflicts exist), Confirm endpoint returns error.

## Confirm Response Format

\\\json
{
  "batchId": "BATCH-20260911-001",
  "status": "confirmed",
  "treeCode": "MATH-2018",
  "totalNodes": 25,
  "summary": {
    "new": 10,
    "update": 5,
    "unchanged": 10
  },
  "results": [
    {
      "keyCode": "G06-NAT",
      "action": "new",
      "nodeId": 456,
      "status": "success"
    },
    {
      "keyCode": "G06-NAT-C01",
      "action": "update",
      "nodeId": 789,
      "status": "success"
    }
  ],
  "completedAt": "2026-09-11T14:30:00Z"
}
\\\

## Update Rules (for upsert/patch)

### Fields That Are Updated
- title, body, sortOrder
- sourcePageStart, sourcePageEnd, sourceExcerpt
- metadata
- status (but status should rarely change)

### Fields That Are NOT Updated
- keyCode (immutable)
- tree (immutable; prevents cross-tree moves)
- nodeType (must delete + recreate to change)
- parent (not auto-changed; manual node edit required)

### Fields That Require Explicit null Clearance
- sourcePageStart, sourcePageEnd: Only null if explicitly set to null
- sourceExcerpt: Only null if explicitly set to null
- metadata: Merged, not replaced (if support added)

### Unchanged Definition
All specified fields have identical values in DB:
- If only title differs → update
- If title not specified and DB title differs → unchanged (title not touched)

## Error Handling

### Validation Errors (Preview Block)

| Scenario | Error Code | Status | Action |
|----------|-----------|--------|--------|
| Schema version != "1.0" | INVALID_SCHEMA_VERSION | preview | Block entire file |
| treeCode not found | TREE_NOT_FOUND | preview | Block entire file |
| Parent keyCode not found | PARENT_NOT_FOUND | conflict | List conflict |
| Parent creates cycle | CYCLE_DETECTED | conflict | List conflict |
| operation = create AND exists | DUPLICATE_KEY | conflict | List conflict |
| nodeType not found | INVALID_NODE_TYPE | conflict | List conflict |
| NodeType incompatibility | TYPE_MISMATCH | conflict | List conflict |

### Execution Errors (Confirm Fails)

| Scenario | Handling |
|----------|----------|
| Data changed since preview | Abort; rerun preview |
| Constraint violation | ROLLBACK; detailed error in batch summary |
| Parent deleted | ROLLBACK; detailed error |
| Any SQL/DB error | ROLLBACK; batch status = failed |

## File Size & Rate Limits

- **Max File Size**: 10 MB
- **Max Nodes per File**: 50,000
- **Max Imports per Tree**: No hard limit (but sequential recommended)
- **Timeout**: Preview 5 min, Confirm 10 min

## Idempotency Examples

### Example 1: Same File Imported Twice

**First Import**
\\\json
{
  "schemaVersion": "1.0",
  "treeCode": "MATH-2018",
  "nodes": [
    {
      "keyCode": "G06",
      "parentKeyCode": null,
      "nodeType": "grade",
      "operation": "upsert",
      "title": "Grade 6"
    }
  ]
}
\\\
Result: new node with id=1

**Second Import (Same File)**
- Preview: action = unchanged (hash matches stored)
- Confirm: No changes, summary reports "unchanged: 1"
- Node still has id=1 (no duplicate created)

### Example 2: Incremental Imports

**First File** (structure):
\\\
G06 (root)
├─ G06-NAT (grade content)
├─ G06-GEO
\\\
Result: 3 nodes

**Second File** (add content to G06-NAT):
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
      "title": "Natural Numbers"
    }
  ]
}
\\\
Result: new node (previous nodes unchanged)

**Third File** (fix title + add requirement):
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
      "title": "Natural Numbers and Sets"
    },
    {
      "keyCode": "G06-NAT-C01-R01",
      "parentKeyCode": "G06-NAT-C01",
      "nodeType": "requirement",
      "operation": "upsert",
      "body": "Use set notation..."
    }
  ]
}
\\\
Result: G06-NAT-C01 updated (title changed), G06-NAT-C01-R01 new

## Schema Evolution Plan

### Version 1.0 (Current)
- Basic CRUD operations
- Single file import
- No multi-file dependencies

### Future Versions (Post-Phase 1)
- 1.1: Support metadata objects
- 1.2: Support source reference linking
- 2.0: Multi-file atomic imports (breaking change)
- 2.1: Import scheduling/async processing

### Backward Compatibility
- Always accept version 1.0
- Reject unknown versions (fail preview)
- Document breaking changes prominently
