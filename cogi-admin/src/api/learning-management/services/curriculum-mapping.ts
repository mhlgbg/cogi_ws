import { extractRelationRef, mergeTenantWhere, resolveCurrentTenantId, toText, whereByParam } from '../../../utils/tenant-scope';

const LEARNING_OBJECT_UID = 'api::learning-object.learning-object';
const STRUCTURED_TREE_UID = 'api::structured-tree.structured-tree';
const STRUCTURED_NODE_UID = 'api::structured-node.structured-node';
const LINK_UID = 'api::learning-object-structured-node-link.learning-object-structured-node-link';
const PURPOSES = new Set(['learn', 'practice', 'assess']);

class CurriculumMappingError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function toPositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function buildPagination(query: any) {
  const page = toPositiveInt(query?.page) || 1;
  const pageSize = Math.min(toPositiveInt(query?.pageSize) || 25, 100);
  return { page, pageSize, start: (page - 1) * pageSize };
}

function normalizePurposeList(body: any): string[] {
  const values = Array.isArray(body?.purposes)
    ? body.purposes
    : body?.purpose
      ? [body.purpose]
      : [];
  const normalized: string[] = [];
  for (const value of values as unknown[]) {
    const purpose = toText(value).toLowerCase();
    if (PURPOSES.has(purpose) && !normalized.includes(purpose)) normalized.push(purpose);
  }
  return normalized;
}

function normalizeNodeRefs(body: any): unknown[] {
  const values = Array.isArray(body?.structuredNodes)
    ? body.structuredNodes
    : body?.structuredNode
      ? [body.structuredNode]
      : body?.node
        ? [body.node]
        : [];
  return [...new Map(values.map((value: unknown) => [String(extractRelationRef(value) || value), value])).values()];
}

function normalizeAudit(existing: unknown): any[] {
  if (Array.isArray(existing)) return existing;
  if (existing && typeof existing === 'object') return [existing];
  return [];
}

function appendAudit(existing: unknown, event: Record<string, unknown>): any[] {
  return [...normalizeAudit(existing), event];
}

async function findLearningObjectInTenant(ref: unknown, tenantId: number | string, transacting?: any) {
  const where = whereByParam(ref);
  if (!where) throw new CurriculumMappingError(400, 'Learning Object id is invalid');
  const row = await strapi.db.query(LEARNING_OBJECT_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    select: ['id', 'documentId', 'code', 'title', 'learningObjectStatus'],
    ...(transacting ? { transacting } : {}),
  } as any);
  if (!row) throw new CurriculumMappingError(404, 'Learning Object not found in current tenant');
  return row;
}

async function findStructuredNode(ref: unknown, transacting?: any) {
  const where = whereByParam(ref);
  if (!where) throw new CurriculumMappingError(400, 'Structured Node id is invalid');
  const row = await strapi.db.query(STRUCTURED_NODE_UID).findOne({
    where,
    select: ['id', 'documentId', 'keyCode', 'title', 'body', 'status', 'sortOrder', 'requirement', 'criterion', 'metadata'],
    populate: {
      tree: { select: ['id', 'documentId', 'treeCode', 'title', 'status'] },
      nodeType: { select: ['id', 'documentId', 'typeCode', 'title', 'status'] },
      parent: { select: ['id', 'documentId', 'keyCode', 'title'] },
    },
    ...(transacting ? { transacting } : {}),
  } as any);
  if (!row) throw new CurriculumMappingError(404, 'Structured Node not found');
  return row;
}

function mapLink(link: any) {
  const node = link?.structuredNode || null;
  const tree = node?.tree || null;
  return {
    id: link?.id,
    documentId: link?.documentId,
    purpose: link?.purpose,
    status: link?.status,
    metadata: link?.metadata ?? null,
    audit: normalizeAudit(link?.audit),
    activatedAt: link?.activatedAt || null,
    archivedAt: link?.archivedAt || null,
    reactivatedAt: link?.reactivatedAt || null,
    createdAt: link?.createdAt || null,
    updatedAt: link?.updatedAt || null,
    structuredNode: node
      ? {
          id: node.id,
          documentId: node.documentId,
          keyCode: node.keyCode,
          title: node.title,
          status: node.status,
          requirement: node.requirement ?? null,
          criterion: node.criterion ?? null,
          metadata: node.metadata ?? null,
          nodeType: node.nodeType
            ? {
                id: node.nodeType.id,
                documentId: node.nodeType.documentId,
                typeCode: node.nodeType.typeCode,
                title: node.nodeType.title,
                status: node.nodeType.status,
              }
            : null,
          tree: tree
            ? {
                id: tree.id,
                documentId: tree.documentId,
                treeCode: tree.treeCode,
                title: tree.title,
                status: tree.status,
              }
            : null,
        }
      : null,
  };
}

export async function listCurriculumTrees(query: any, tenantId: number | string) {
  const { page, pageSize, start } = buildPagination(query);
  const status = toText(query?.status).toLowerCase();
  const search = toText(query?.search || query?.q);
  const clauses: any[] = [];
  if (status) {
    if (!['draft', 'active', 'archived'].includes(status)) {
      throw new CurriculumMappingError(400, 'Invalid Structured Tree status');
    }
    if (status === 'archived') {
      throw new CurriculumMappingError(403, 'Archived Structured Trees cannot be referenced');
    }
    clauses.push({ status });
  } else {
    clauses.push({ status: { $in: ['draft', 'active'] } });
  }
  if (search) {
    clauses.push({
      $or: [
        { treeCode: { $containsi: search } },
        { title: { $containsi: search } },
        { description: { $containsi: search } },
      ],
    });
  }
  const where = clauses.length > 1 ? { $and: clauses } : clauses[0];
  const [rows, total] = await Promise.all([
    strapi.db.query(STRUCTURED_TREE_UID).findMany({
      where,
      offset: start,
      limit: pageSize,
      orderBy: [{ treeCode: 'asc' }, { id: 'asc' }],
      select: ['id', 'documentId', 'treeCode', 'title', 'description', 'status'],
    }),
    strapi.db.query(STRUCTURED_TREE_UID).count({ where }),
  ]);
  return {
    data: rows || [],
    meta: {
      pagination: { page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)), total },
    },
  };
}

export async function listCurriculumNodes(treeRef: unknown, query: any, tenantId: number | string) {
  const treeWhere = whereByParam(treeRef);
  if (!treeWhere) throw new CurriculumMappingError(400, 'Structured Tree id is invalid');
  const tree = await strapi.db.query(STRUCTURED_TREE_UID).findOne({
    where: treeWhere,
    select: ['id', 'documentId', 'treeCode', 'title', 'status'],
  });
  if (!tree) throw new CurriculumMappingError(404, 'Structured Tree not found');
  if (tree.status === 'archived') throw new CurriculumMappingError(403, 'Archived Structured Tree cannot be referenced');

  const { page, pageSize, start } = buildPagination(query);
  const status = toText(query?.status).toLowerCase();
  const search = toText(query?.search || query?.q);
  const clauses: any[] = [{ tree: tree.id }];
  if (status) {
    if (!['draft', 'active'].includes(status)) {
      throw new CurriculumMappingError(400, 'Node status must be draft or active');
    }
    clauses.push({ status });
  } else {
    clauses.push({ status: { $in: ['draft', 'active'] } });
  }
  if (query?.parentId !== undefined && query?.parentId !== null && toText(query.parentId) !== '') {
    clauses.push({ parent: toText(query.parentId) === 'null' ? null : whereByParam(query.parentId) });
  }
  if (query?.nodeTypeId) clauses.push({ nodeType: whereByParam(query.nodeTypeId) });
  if (search) {
    clauses.push({
      $or: [
        { keyCode: { $containsi: search } },
        { title: { $containsi: search } },
        { body: { $containsi: search } },
      ],
    });
  }
  const where = { $and: clauses };
  const [rows, total] = await Promise.all([
    strapi.db.query(STRUCTURED_NODE_UID).findMany({
      where,
      offset: start,
      limit: pageSize,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: ['id', 'documentId', 'keyCode', 'title', 'body', 'bodyFormat', 'requirement', 'criterion', 'status', 'sortOrder', 'metadata'],
      populate: {
        tree: { select: ['id', 'documentId', 'treeCode', 'title', 'status'] },
        nodeType: { select: ['id', 'documentId', 'typeCode', 'title', 'status'] },
        parent: { select: ['id', 'documentId', 'keyCode', 'title'] },
      },
    }),
    strapi.db.query(STRUCTURED_NODE_UID).count({ where }),
  ]);
  return {
    tree,
    data: rows || [],
    meta: {
      pagination: { page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)), total },
    },
  };
}

export async function getCurriculumHierarchy(treeRef: unknown, tenantId: number | string) {
  const treeWhere = whereByParam(treeRef);
  if (!treeWhere) throw new CurriculumMappingError(400, 'Structured Tree id is invalid');
  const tree = await strapi.db.query(STRUCTURED_TREE_UID).findOne({
    where: treeWhere,
    select: ['id', 'documentId', 'treeCode', 'title', 'status'],
  });
  if (!tree) throw new CurriculumMappingError(404, 'Structured Tree not found');
  if (tree.status === 'archived') throw new CurriculumMappingError(403, 'Archived Structured Tree cannot be referenced');
  const nodes = await strapi.db.query(STRUCTURED_NODE_UID).findMany({
    where: {
      $and: [
        { tree: tree.id },
        { status: { $in: ['draft', 'active'] } },
      ],
    },
    limit: 10000,
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: ['id', 'documentId', 'keyCode', 'title', 'body', 'bodyFormat', 'requirement', 'criterion', 'status', 'sortOrder', 'metadata'],
    populate: {
      tree: { select: ['id', 'documentId', 'treeCode', 'title', 'status'] },
      nodeType: { select: ['id', 'documentId', 'typeCode', 'title', 'status'] },
      parent: { select: ['id', 'documentId', 'keyCode', 'title'] },
    },
  });
  const roots: any[] = [];
  const childrenByParent = new Map<number, any[]>();
  for (const node of nodes as any[]) {
    const parentId = Number(node?.parent?.id || 0);
    if (!parentId) roots.push(node);
    else {
      const children = childrenByParent.get(parentId) || [];
      children.push(node);
      childrenByParent.set(parentId, children);
    }
  }
  function build(node: any): any {
    const children = (childrenByParent.get(Number(node.id)) || []).map(build);
    return { ...node, children };
  }
  return { tree, hierarchy: roots.map(build) };
}

export async function listLearningObjectCurriculumLinks(ref: unknown, query: any, tenantId: number | string) {
  await findLearningObjectInTenant(ref, tenantId);
  const learningObject = await strapi.db.query(LEARNING_OBJECT_UID).findOne({
    where: mergeTenantWhere(whereByParam(ref), tenantId),
  });
  const status = toText(query?.status).toLowerCase();
  if (status && !['active', 'archived'].includes(status)) {
    throw new CurriculumMappingError(400, 'Link status must be active or archived');
  }
  const purpose = toText(query?.purpose).toLowerCase();
  if (purpose && !PURPOSES.has(purpose)) {
    throw new CurriculumMappingError(400, 'Invalid purpose');
  }
  const where: any = mergeTenantWhere({
    learningObject: learningObject.id,
    ...(status ? { status } : {}),
    ...(purpose ? { purpose } : {}),
  }, tenantId);
  const { page, pageSize, start } = buildPagination(query);
  const [rows, total] = await Promise.all([
    strapi.db.query(LINK_UID).findMany({
      where,
      offset: start,
      limit: pageSize,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      populate: {
        structuredNode: {
          select: ['id', 'documentId', 'keyCode', 'title', 'status', 'requirement', 'criterion', 'metadata'],
          populate: {
            tree: { select: ['id', 'documentId', 'treeCode', 'title', 'status'] },
            nodeType: { select: ['id', 'documentId', 'typeCode', 'title', 'status'] },
          },
        },
      },
    }),
    strapi.db.query(LINK_UID).count({ where }),
  ]);
  return {
    data: (rows || []).map(mapLink),
    meta: {
      pagination: { page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)), total },
    },
  };
}

export async function attachLearningObjectCurriculumLinks(ref: unknown, body: any, tenantId: number | string, authUser: any) {
  const learningObject = await findLearningObjectInTenant(ref, tenantId);
  const purposes = normalizePurposeList(body);
  if (!purposes.length) throw new CurriculumMappingError(400, 'At least one purpose is required');
  const rawNodeRefs = normalizeNodeRefs(body);
  if (!rawNodeRefs.length) throw new CurriculumMappingError(400, 'At least one Structured Node is required');

  const nodeRows: any[] = [];
  for (const nodeRef of rawNodeRefs) {
    const node = await findStructuredNode(nodeRef);
    if (node.status === 'archived') {
      throw new CurriculumMappingError(409, `Structured Node ${node.keyCode || node.documentId} is archived`);
    }
    if (!node.tree || node.tree.status === 'archived') {
      throw new CurriculumMappingError(409, `Structured Tree ${node.tree?.treeCode || ''} is archived`);
    }
    if (!['draft', 'active'].includes(node.status) || !['draft', 'active'].includes(node.tree.status)) {
      throw new CurriculumMappingError(400, 'Structured Node and tree must be draft or active');
    }
    nodeRows.push(node);
  }

  const metadata = body?.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
    ? body.metadata
    : null;
  const now = new Date().toISOString();
  const actorId = toPositiveInt(authUser?.id);

  return strapi.db.transaction(async ({ trx }: any) => {
    const counts = { created: 0, reactivated: 0, unchanged: 0 };
    const links: any[] = [];
    for (const node of nodeRows) {
      for (const purpose of purposes) {
        const existing = await strapi.db.query(LINK_UID).findOne({
          where: mergeTenantWhere({
            learningObject: learningObject.id,
            structuredNode: node.id,
            purpose,
          }, tenantId),
          populate: {
            structuredNode: {
              select: ['id', 'documentId', 'keyCode', 'title', 'status'],
              populate: {
                tree: { select: ['id', 'documentId', 'treeCode', 'title', 'status'] },
                nodeType: { select: ['id', 'documentId', 'typeCode', 'title', 'status'] },
              },
            },
          },
          transacting: trx,
        } as any);

        if (existing?.status === 'active') {
          counts.unchanged += 1;
          links.push(mapLink(existing));
          continue;
        }

        if (existing?.status === 'archived') {
          const audit = appendAudit(existing.audit, {
            action: 'reactivate',
            actorId,
            occurredAt: now,
            nodeKeyCode: node.keyCode,
            purpose,
          });
          const updated = await strapi.db.query(LINK_UID).update({
            where: { id: existing.id },
            data: {
              status: 'active',
              tenantId: Number(tenantId),
              learningObjectId: learningObject.id,
              structuredNodeId: node.id,
              metadata: metadata ?? existing.metadata ?? null,
              audit,
              reactivatedAt: now,
              activatedAt: now,
              archivedAt: null,
              updatedBy: actorId,
            },
            transacting: trx,
          } as any);
          counts.reactivated += 1;
          links.push(mapLink({ ...existing, ...updated, status: 'active', reactivatedAt: now, activatedAt: now, archivedAt: null }));
          continue;
        }

        const created = await strapi.db.query(LINK_UID).create({
          data: {
            tenant: tenantId,
            learningObject: learningObject.id,
            structuredNode: node.id,
            tenantId: Number(tenantId),
            learningObjectId: learningObject.id,
            structuredNodeId: node.id,
            purpose,
            status: 'active',
            metadata,
            audit: [{ action: 'create', actorId, occurredAt: now, nodeKeyCode: node.keyCode, purpose }],
            activatedAt: now,
            createdBy: actorId,
            updatedBy: actorId,
          },
          transacting: trx,
        } as any);
        counts.created += 1;
        links.push(mapLink({
          ...created,
          structuredNode: node,
        }));
      }
    }
    return { ...counts, links };
  });
}

export async function archiveLearningObjectCurriculumLink(linkRef: unknown, tenantId: number | string, authUser: any, reason?: unknown) {
  const where = whereByParam(linkRef);
  if (!where) throw new CurriculumMappingError(400, 'Curriculum Link id is invalid');
  const existing = await strapi.db.query(LINK_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
  });
  if (!existing) throw new CurriculumMappingError(404, 'Curriculum Link not found in current tenant');
  if (existing.status === 'archived') return mapLink(existing);

  const now = new Date().toISOString();
  const actorId = toPositiveInt(authUser?.id);
  const audit = appendAudit(existing.audit, {
    action: 'archive',
    actorId,
    occurredAt: now,
    reason: toText(reason) || null,
  });
  const updated = await strapi.db.query(LINK_UID).update({
    where: { id: existing.id },
    data: {
      status: 'archived',
      archivedAt: now,
      audit,
      updatedBy: actorId,
    },
  } as any);
  return mapLink(updated);
}

export async function listLearningObjectsForCurriculumNode(nodeRef: unknown, query: any, tenantId: number | string) {
  const node = await findStructuredNode(nodeRef);
  if (node.status === 'archived' || node.tree?.status === 'archived') {
    throw new CurriculumMappingError(404, 'Structured Node is archived');
  }
  const purpose = toText(query?.purpose).toLowerCase();
  if (purpose && !PURPOSES.has(purpose)) throw new CurriculumMappingError(400, 'Invalid purpose');
  const { page, pageSize, start } = buildPagination(query);
  const linkWhere = mergeTenantWhere({
    structuredNode: node.id,
    status: 'active',
    ...(purpose ? { purpose } : {}),
  }, tenantId);
  const links = await strapi.db.query(LINK_UID).findMany({
    where: linkWhere,
    populate: {
      learningObject: {
        select: ['id', 'documentId', 'code', 'title', 'description', 'learningObjectStatus', 'estimatedMinutes'],
      },
    },
  });

  const uniqueObjects = new Map<number, any>();
  for (const link of links || []) {
    const learningObject = link.learningObject;
    if (!learningObject?.id) continue;
    if (learningObject.learningObjectStatus === 'archived') continue;
    uniqueObjects.set(learningObject.id, learningObject);
  }
  const search = toText(query?.search || query?.q).toLowerCase();
  const filtered = [...uniqueObjects.values()].filter((item) => {
    if (!search) return true;
    return `${item.code || ''} ${item.title || ''} ${item.description || ''}`.toLowerCase().includes(search);
  });
  const total = filtered.length;
  const paged = filtered.slice(start, start + pageSize);
  const data = paged.map((item) => ({
    id: item.id,
    documentId: item.documentId,
    code: item.code,
    title: item.title,
    description: item.description,
    learningObjectStatus: item.learningObjectStatus,
    estimatedMinutes: item.estimatedMinutes,
  }));
  return {
    node: {
      id: node.id,
      documentId: node.documentId,
      keyCode: node.keyCode,
      title: node.title,
      status: node.status,
      tree: node.tree,
    },
    data,
    meta: {
      pagination: { page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)), total },
    },
  };
}

export async function countLearningObjectCurriculumLinks(ref: unknown, tenantId: number | string) {
  const learningObject = await findLearningObjectInTenant(ref, tenantId);
  return strapi.db.query(LINK_UID).count({
    where: mergeTenantWhere({ learningObject: learningObject.id }, tenantId),
  });
}
