# STRUCTURED TREE MANAGER – DATA MODEL DIAGRAM & RELATIONSHIPS

## Entity Relationship Diagram

### High-Level Architecture

\\\
┌─────────────────────────────────────────────────────────────┐
│                    STRUCTURED TREE SYSTEM                   │
└─────────────────────────────────────────────────────────────┘
                              │
                    ┌─────────┴──────────┐
                    │                    │
           ┌────────▼───────┐    ┌─────▼─────────────┐
           │ structured-tree │    │ structured-    │
           │  (Collection)   │    │  node-type     │
           ├─────────────────┤    │ (Collection)    │
           │ • treeCode (U)  │    ├─────────────────┤
           │ • name          │    │ • typeCode (U)  │
           │ • description   │    │ • name          │
           │ • status        │    │ • allowsChildren│
           │ • sourceDoc (R) │    │ • isAssessable  │
           └────────┬────────┘    └────────────────┘
                    │                     ▲
                    │                     │
                    │ 1:N                 │ 1:N
                    │                     │
           ┌────────▼─────────────────────┤
           │   structured-node            │
           │     (Collection)             │
           ├──────────────────────────────┤
           │ • tree (FK) ◄────────────────┘
           │ • keyCode (U w/ tree)        
           │ • nodeType (FK) ───────┐
           │ • parent (FK, self) ────┴──→ (self-relation, optional)
           │ • title
           │ • body (richtext)
           │ • sortOrder
           │ • sourcePageStart
           │ • sourcePageEnd
           │ • sourceExcerpt
           │ • metadata (json)
           │ • status
           └─────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│           IMPORT WORKFLOW & TRACKING                         │
└──────────────────────────────────────────────────────────────┘
                              │
           ┌──────────────────┴──────────────────┐
           │                                     │
    ┌──────▼──────────────┐           ┌────────▼──────────┐
    │structured-import-   │           │  (Optional)       │
    │    batch           │           │structured-import- │
    │ (Collection)       │           │item-log           │
    ├────────────────────┤           │(Collection)        │
    │ • batchCode (U)    │           ├────────────────────┤
    │ • tree (FK)        │           │ • batch (FK)       │
    │ • fileName         │─────────→ │ • node (FK)        │
    │ • schemaVersion    │           │ • operation        │
    │ • status           │           │ • newValues        │
    │ • summary          │           │ • errorMessage     │
    │ • stats (N,U,UC,C) │           └────────────────────┘
    │ • executedBy       │
    │ • startedAt        │
    │ • fileHash         │
    └────────────────────┘
\\\

## Key Constraints & Indexes

### Unique Constraints
1. **structured-tree**: treeCode (globally unique)
2. **structured-node**: Composite (tree, keyCode)
3. **structured-node-type**: typeCode (globally unique)
4. **structured-import-batch**: batchCode (globally unique)

### Indexes for Performance
1. structured-node: (tree, keyCode) - uniqueness + query performance
2. structured-node: (tree, parent) - hierarchy traversal
3. structured-node: (tree, nodeType) - type filtering
4. structured-node: (status) - active/draft filtering
5. structured-import-batch: (tree, status) - recent imports

## Data Integrity Rules

### Node Insertion
1. Must reference existing tree
2. Must reference existing node-type
3. If parent specified: must exist in same tree
4. No cycles allowed in parent chain
5. Node type compatibility check (parent's type must allow this child type)

### Node Updates
1. Cannot change tree (immutable)
2. Cannot change keyCode (immutable)
3. Cannot change nodeType (must delete + recreate)
4. Cannot change parent to create cycle
5. Only specified fields are updated (no implicit nullification)

### Import Operations
- Create: Fail if tree+keyCode exists
- Upsert: Create if missing, update if exists (and fields differ)
- Patch: Fail if not exists, update only specified fields

### Soft Deletes
- Use status enum (draft|active|archived)
- Query should exclude archived by default
- Preserve referential integrity

## Relationship Details

### structured-tree → curriculum-source-document
- Optional, read-only reference
- No cascading deletes
- Used for metadata only (don't enforce integrity here)

### structured-node → structured-tree  
- Required, foreign key
- Delete tree = cascade delete all nodes
- OR: Archive tree + archive all nodes (preferred)

### structured-node → structured-node-type
- Required, foreign key
- Cannot delete node-type if nodes reference it
- Changing node-type requires delete+recreate node

### structured-node → structured-node (self)
- Optional parent reference
- Self-relation for hierarchy
- Prevent cycles with validation logic

### structured-import-batch → structured-tree
- Required, identifies target tree
- Used for audit trail

### structured-import-batch → plugin::users-permissions.user
- executedBy field
- Track who performed import

## Multi-Tenancy Considerations

If project uses multi-tenancy:
1. Add tenant relation to structured-tree
2. Enforce tenant isolation in all queries
3. Follow existing patterns from other collections (if any)

Current assumption: Platform-wide (no tenant isolation needed for Phase 1)

## Performance Optimization Strategy

### Query Patterns
1. List trees: Simple select with status filter
2. Load tree nodes: Fetch with join to node-type
3. Tree hierarchy view: Recursive query or multiple fetches with caching
4. Assessable nodes: Filter by nodeType.isAssessable = true

### Caching Strategy
- In-memory preview cache during import (globalThis, same as curriculum)
- Frontend: Cache node list per tree, invalidate on import confirm
- No persistent query caching (keep DB source of truth)

### Lazy Loading
- Tree view: Load first level, fetch children on expand
- Import preview: Paginate results if >1000 nodes
- Batch history: Paginate by 20-50 items

## Concurrency & Transactions

### Import Transaction
- Lock tree during preview/confirm
- Use database transaction (Strapi strapi.db.transaction)
- Atomic: All nodes succeed or all rollback
- Session cache prevents stale data between preview and confirm

### Concurrent Imports
- Recommended: Serialize per tree (queue imports)
- Alternative: Unique constraint prevents duplicate keyCode
- Conflict resolution: Last-write-wins via import order

### Node Updates
- No special locking needed (standard CRUD)
- Each update is atomic in Strapi

## Archive vs. Delete

### Why Soft Delete?
1. Preserve audit trail (import-batch references)
2. Maintain referential integrity
3. Support undo operations
4. Historical queries

### Query Rules
- By default: Exclude archived
- Admin can query archived separately
- Archive tree = cascade archive children
- Unarchive must be explicit (no cascade)
