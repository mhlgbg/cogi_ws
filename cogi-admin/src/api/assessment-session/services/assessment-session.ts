import { createHash } from 'node:crypto';
import { factories } from '@strapi/strapi';
import { extractRelationRef, mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';
import { buildAssessmentSessionSnapshot, ensureVersionIsEligibleForSession, isSnapshotComplete, validateStatusTransition } from '../../../utils/exam-session-workflow';
import { assessVersionQuality } from '../../assessment-quality/services/assessment-quality';

const ASSESSMENT_SESSION_UID = 'api::assessment-session.assessment-session';
const EXAM_CAMPAIGN_UID = 'api::exam-campaign.exam-campaign';
const EXAM_SLOT_UID = 'api::exam-slot.exam-slot';
const ASSESSMENT_VERSION_UID = 'api::assessment-version.assessment-version';
const ASSESSMENT_UID = 'api::assessment.assessment';
const SUBJECT_UID = 'api::subject.subject';
const USER_TENANT_UID = 'api::user-tenant.user-tenant';
const SESSION_EXAM_FORM_UID = 'api::session-exam-form.session-exam-form';
const ASSESSMENT_ATTEMPT_UID = 'api::assessment-attempt.assessment-attempt';

const APPLY_EXAM_FORMS_PREVIEW_CACHE = new Map<string, any>();
const APPLY_EXAM_FORMS_PREVIEW_TTL_MS = 10 * 60 * 1000;

type SessionPayload = {
  tenant?: unknown;
  campaign?: unknown;
  slot?: unknown;
  subject?: unknown;
  assessment?: unknown;
  assessmentVersion?: unknown;
  code?: string;
  name?: string;
  status?: string;
  durationMinutes?: number;
  startAt?: string | null;
  endAt?: string | null;
  snapshot?: unknown;
  settings?: unknown;
};

async function resolveAuthUser(ctx: any) {
  const stateUser = ctx.state?.user;
  if (stateUser?.id) return stateUser;
  const authHeader = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
  const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;
  try {
    const jwtService = strapi.plugin('users-permissions')?.service('jwt');
    if (!jwtService) return null;
    const decoded = await jwtService.verify(token);
    if (!decoded?.id) return null;
    return strapi.db.query('plugin::users-permissions.user').findOne({
      where: { id: decoded.id },
      select: ['id', 'email', 'blocked'],
    });
  } catch {
    return null;
  }
}

async function userHasTenantAccess(userId: number, tenantId: number | string) {
  const membership = await strapi.db.query(USER_TENANT_UID).findOne({
    where: {
      user: userId,
      tenant: tenantId,
      userTenantStatus: 'active',
    },
    select: ['id'],
  });
  return Boolean(membership?.id);
}

function ensureValidation(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

function unwrapRequestData(input: unknown) {
  if (!input || typeof input !== 'object') {
    return input ?? {};
  }

  const record = input as Record<string, unknown>;
  if (record.data && typeof record.data === 'object' && !Array.isArray(record.data)) {
    return record.data;
  }

  if (record.data !== undefined) {
    return record.data;
  }

  return record;
}

function normalizeSessionRequestPayload(input: unknown) {
  const payload = (unwrapRequestData(input) ?? {}) as Record<string, any>;
  const normalized = { ...payload };

  const campaignValue = payload.campaign ?? payload.campaignId ?? payload.campaignDocumentId ?? payload.campaignRef ?? null;
  const slotValue = payload.slot ?? payload.slotId ?? payload.slotDocumentId ?? payload.slotRef ?? null;
  const subjectValue = payload.subject ?? payload.subjectId ?? payload.subjectDocumentId ?? payload.subjectRef ?? null;
  const assessmentValue = payload.assessment ?? payload.assessmentId ?? payload.assessmentDocumentId ?? payload.assessmentRef ?? null;
  const assessmentVersionValue = payload.assessmentVersion ?? payload.assessmentVersionId ?? payload.assessmentVersionDocumentId ?? payload.assessmentVersionRef ?? null;

  if (campaignValue !== null && campaignValue !== undefined) normalized.campaign = campaignValue;
  if (slotValue !== null && slotValue !== undefined) normalized.slot = slotValue;
  if (subjectValue !== null && subjectValue !== undefined) normalized.subject = subjectValue;
  if (assessmentValue !== null && assessmentValue !== undefined) normalized.assessment = assessmentValue;
  if (assessmentVersionValue !== null && assessmentVersionValue !== undefined) normalized.assessmentVersion = assessmentVersionValue;

  return normalized;
}

async function fetchEntityByRef(uid: string, ref: unknown, tenantId: number | string) {
  const relationRef = extractRelationRef(ref);
  if (relationRef === null || relationRef === undefined || relationRef === '') {
    return null;
  }

  const numericRef = Number(relationRef);
  let entity = null;

  if (typeof relationRef === 'number' || (typeof relationRef === 'string' && String(numericRef) === String(relationRef) && Number.isFinite(numericRef))) {
    entity = await strapi.db.query(uid).findOne({
      where: mergeTenantWhere({ id: numericRef }, tenantId),
      populate: ['tenant', 'subject', 'assessment', 'assessmentVersion', 'campaign', 'slot'],
    });
  }

  if (!entity && typeof relationRef === 'string') {
    entity = await strapi.db.query(uid).findOne({
      where: mergeTenantWhere({ documentId: relationRef }, tenantId),
      populate: ['tenant', 'subject', 'assessment', 'assessmentVersion', 'campaign', 'slot'],
    });
  }

  return entity;
}

async function assertTenantScopedEntity(uid: string, ref: unknown, tenantId: number | string, label: string) {
  const entity = await fetchEntityByRef(uid, ref, tenantId);
  if (!entity) {
    throw new Error(`${label} is invalid`);
  }
  return entity;
}

function toRelationFilter(ref: unknown) {
  const relationRef = extractRelationRef(ref);
  if (relationRef === null || relationRef === undefined || relationRef === '') {
    return null;
  }

  const numericRef = Number(relationRef);
  if (Number.isFinite(numericRef) && String(numericRef) === String(relationRef)) {
    return { id: { $eq: numericRef } };
  }

  return { documentId: { $eq: String(relationRef) } };
}

const CLONE_CACHE = new Map<string, any>();
const CLONE_CACHE_TTL_MS = 60 * 1000;

function normalizeCloneCount(input: unknown): number {
  const parsed = Number(input);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
    throw new Error('Số phiên cần nhân bản phải từ 1 đến 10');
  }
  return parsed;
}

function escapeNamePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCloneCacheKey(tenantId: number | string, sessionId: number | string, idempotencyKey: string) {
  return `${tenantId}:${String(sessionId)}:${idempotencyKey}`;
}

async function findSessionByRef(uid: string, tenantId: number | string, ref: unknown) {
  const sessionRef = extractRelationRef(ref);
  if (sessionRef === null || sessionRef === undefined || sessionRef === '') {
    return null;
  }

  let session = null;
  const numericRef = Number(sessionRef);
  if (Number.isFinite(numericRef) && String(numericRef) === String(sessionRef)) {
    session = await strapi.db.query(uid).findOne({
      where: mergeTenantWhere({ id: numericRef }, tenantId),
      populate: ['campaign', 'slot', 'subject'],
    });
  }

  if (!session && typeof sessionRef === 'string') {
    session = await strapi.db.query(uid).findOne({
      where: mergeTenantWhere({ documentId: sessionRef }, tenantId),
      populate: ['campaign', 'slot', 'subject'],
    });
  }

  return session;
}

async function buildClonePlan(source: any, tenantId: number | string, count: number) {
  const subjectCode = String(source.subject?.code || source.subject?.title || source.subject?.name || 'SUBJECT').trim() || 'SUBJECT';
  const slotCode = String(source.slot?.code || source.slot?.name || 'SLOT').trim() || 'SLOT';
  const sessionQuery = await strapi.db.query(ASSESSMENT_SESSION_UID).findMany({
    where: mergeTenantWhere({
      campaign: { id: { $eq: Number(source.campaign?.id || source.campaign || 0) } },
      slot: { id: { $eq: Number(source.slot?.id || source.slot || 0) } },
      subject: { id: { $eq: Number(source.subject?.id || source.subject || 0) } },
    }, tenantId),
    select: ['code', 'name'],
  });

  const usedCodeNumbers = new Set<number>();
  const usedNameNumbers = new Set<number>();
  const subjectPattern = new RegExp(`^${escapeNamePattern(subjectCode)}-${escapeNamePattern(slotCode)}-PT(\\d+)$`, 'i');
  const codePattern = /^PT(\d+)$/i;

  for (const row of sessionQuery || []) {
    const codeMatch = String(row.code || '').match(codePattern);
    if (codeMatch && codeMatch[1]) {
      const parsed = Number(codeMatch[1]);
      if (Number.isFinite(parsed)) usedCodeNumbers.add(parsed);
    }

    const nameMatch = String(row.name || '').match(subjectPattern);
    if (nameMatch && nameMatch[1]) {
      const parsed = Number(nameMatch[1]);
      if (Number.isFinite(parsed)) usedNameNumbers.add(parsed);
    }
  }

  let nextCodeNumber = 1;
  while (usedCodeNumbers.has(nextCodeNumber)) {
    nextCodeNumber += 1;
  }

  let nextNameNumber = 1;
  while (usedNameNumbers.has(nextNameNumber)) {
    nextNameNumber += 1;
  }

  const plans: Array<{ code: string; name: string }> = [];
  for (let i = 0; i < count; i += 1) {
    while (usedCodeNumbers.has(nextCodeNumber)) {
      nextCodeNumber += 1;
    }
    while (usedNameNumbers.has(nextNameNumber)) {
      nextNameNumber += 1;
    }

    const code = `PT${String(nextCodeNumber).padStart(3, '0')}`;
    const name = `${subjectCode}-${slotCode}-PT${String(nextNameNumber).padStart(2, '0')}`;

    usedCodeNumbers.add(nextCodeNumber);
    usedNameNumbers.add(nextNameNumber);
    nextCodeNumber += 1;
    nextNameNumber += 1;
    plans.push({ code, name });
  }

  return plans;
}

function resolveSessionRef(ctx: any): unknown {
  return ctx.params?.id ?? ctx.params?.documentId ?? ctx.params?.sessionId ?? ctx.params?.assessmentSession ?? null;
}

function toIdSet(values: unknown[]): Set<number> {
  const set = new Set<number>();
  for (const value of values || []) {
    const parsed = Number(value);
    if (Number.isInteger(parsed) && parsed > 0) set.add(parsed);
  }
  return set;
}

function normalizePayload(body: any) {
  if (body?.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
    return body.data;
  }
  return (body && typeof body === 'object') ? body : {};
}

function cleanupApplyPreviewCache() {
  const now = Date.now();
  for (const [token, payload] of APPLY_EXAM_FORMS_PREVIEW_CACHE.entries()) {
    if (now - Number(payload?.createdAt || 0) > APPLY_EXAM_FORMS_PREVIEW_TTL_MS) {
      APPLY_EXAM_FORMS_PREVIEW_CACHE.delete(token);
    }
  }
}

function makeExamFormVersionSignature(forms: any[] = []) {
  const parts = (forms || [])
    .map((row) => Number(row?.assessmentVersion?.id || row?.assessmentVersion || 0))
    .filter((id) => id > 0)
    .sort((a, b) => a - b);
  return JSON.stringify(parts);
}

function buildAttemptSessionRefTokens(session: any) {
  const id = Number(session?.id || 0);
  const code = String(session?.code || '').trim();
  const documentId = String(session?.documentId || '').trim();
  return Array.from(new Set([
    code,
    documentId,
    id > 0 ? `assessment-session:${id}` : '',
    id > 0 ? `session:${id}` : '',
    id > 0 ? `assessmentSession:${id}` : '',
  ].filter(Boolean)));
}

async function loadSessionExamForms(sessionId: number, tenantId: number | string, trx?: any) {
  const params: any = {
    where: mergeTenantWhere({ assessmentSession: sessionId }, tenantId),
    populate: ['assessment', 'assessmentVersion'],
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  };
  if (trx) params.transacting = trx;
  return strapi.db.query(SESSION_EXAM_FORM_UID).findMany(params);
}

async function findSessionWithRelationsByRef(sessionRef: unknown, tenantId: number | string, trx?: any) {
  const params: any = {
    where: mergeTenantWhere(whereByParam(sessionRef), tenantId),
    populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion'],
  };
  if (trx) params.transacting = trx;
  return strapi.db.query(ASSESSMENT_SESSION_UID).findOne(params);
}

async function checkSessionHasAttempts(session: any, tenantId: number | string) {
  const status = String(session?.status || '').toLowerCase();
  if (['active', 'ended', 'finalized'].includes(status)) return true;

  const tokens = buildAttemptSessionRefTokens(session);
  const whereClauses: any[] = [];
  if (tokens.length > 0) {
    whereClauses.push({
      $or: tokens.map((token) => ({ sourceRef: { $containsi: token } })),
    });
  }

  const forms = await loadSessionExamForms(Number(session?.id || 0), tenantId);
  const versionIds = Array.from(new Set((forms || [])
    .map((form: any) => Number(form?.assessmentVersion?.id || 0))
    .filter((id: number) => id > 0)));
  const hasSessionWindow = Boolean(session?.startAt && session?.endAt);
  if (versionIds.length > 0 && hasSessionWindow) {
    const start = new Date(session.startAt);
    const end = new Date(session.endAt);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      start.setHours(start.getHours() - 24);
      end.setHours(end.getHours() + 24);
      whereClauses.push({
        $and: [
          { assessmentVersion: { id: { $in: versionIds } } },
          { startedAt: { $gte: start.toISOString() } },
          { startedAt: { $lte: end.toISOString() } },
        ],
      });
    }
  }

  if (whereClauses.length === 0) return false;

  const count = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).count({
    where: mergeTenantWhere({
      sourceType: { $eq: 'exam' },
      $or: whereClauses,
    }, tenantId),
  });
  return Number(count || 0) > 0;
}

async function classifyTargetSessionForApply({
  sourceSession,
  sourceForms,
  targetSession,
  tenantId,
}: {
  sourceSession: any;
  sourceForms: any[];
  targetSession: any;
  tenantId: number | string;
}) {
  const reasons: string[] = [];
  if (!targetSession?.id) {
    return { decision: 'BLOCKED', reasons: ['Phiên đích không tồn tại.'], currentForms: [], currentSignature: '[]' };
  }

  if (String(targetSession?.tenant?.id || targetSession?.tenant || tenantId) !== String(tenantId)) {
    reasons.push('Phiên đích không thuộc tenant hiện tại.');
  }

  if (String(targetSession?.campaign?.id || targetSession?.campaign) !== String(sourceSession?.campaign?.id || sourceSession?.campaign)) {
    reasons.push('Phiên đích không cùng đợt thi với phiên nguồn.');
  }

  if (String(targetSession?.subject?.id || targetSession?.subject) !== String(sourceSession?.subject?.id || sourceSession?.subject)) {
    reasons.push('Phiên đích khác môn thi so với phiên nguồn.');
  }

  const targetStatus = String(targetSession?.status || '').toLowerCase();
  if (!['draft', 'ready'].includes(targetStatus)) {
    reasons.push('Trạng thái phiên đích không cho phép sửa bộ đề.');
  }

  const hasAttempts = await checkSessionHasAttempts(targetSession, tenantId);
  if (hasAttempts) {
    reasons.push('Phiên đích đã phát sinh lượt thi/bài làm, không thể thay đổi bộ đề.');
  }

  const currentForms = await loadSessionExamForms(Number(targetSession.id), tenantId);
  const sourceSignature = makeExamFormVersionSignature(sourceForms);
  const currentSignature = makeExamFormVersionSignature(currentForms);

  if (reasons.length > 0) {
    return { decision: 'BLOCKED', reasons, currentForms, currentSignature, sourceSignature };
  }

  if (currentSignature === sourceSignature) {
    return { decision: 'SKIP', reasons: ['Phiên đã có đúng bộ đề như phiên nguồn.'], currentForms, currentSignature, sourceSignature };
  }

  if (!currentForms || currentForms.length === 0) {
    return { decision: 'APPLY', reasons: [], currentForms, currentSignature, sourceSignature };
  }

  return {
    decision: 'REPLACE',
    reasons: ['Phiên đích có bộ đề khác phiên nguồn, cần xác nhận thay thế.'],
    currentForms,
    currentSignature,
    sourceSignature,
  };
}

async function validateCloneRequest(ctx: any, tenantId: number | string) {
  const sourceRef = resolveSessionRef(ctx) ?? '';
  const source = await findSessionByRef(ASSESSMENT_SESSION_UID, tenantId, sourceRef);
  if (!source) {
    throw new Error('Phiên thi nguồn không tồn tại trong tenant hiện tại');
  }

  const payload = normalizeSessionRequestPayload(ctx.request?.body ?? ctx.body ?? {}) as Record<string, any>;
  const count = normalizeCloneCount(payload.count ?? 1);
  const idempotencyKey = String(payload.idempotencyKey || `${source.id}:${count}:${Date.now()}`);

  if (!source.campaign || !source.slot || !source.subject) {
    throw new Error('Phiên thi nguồn không còn hợp lệ để nhân bản');
  }

  return { source, count, idempotencyKey };
}

async function validateCloneSessionPayload(payload: SessionPayload, tenantId: number | string) {
  ensureValidation(Boolean(payload?.campaign), 'campaign is required');
  ensureValidation(Boolean(payload?.slot), 'slot is required');
  ensureValidation(Boolean(payload?.subject), 'subject is required');
  ensureValidation(Boolean(payload?.code), 'code is required');
  ensureValidation(Boolean(payload?.name), 'name is required');
  ensureValidation(Number(payload?.durationMinutes || 0) > 0, 'durationMinutes must be greater than zero');

  const campaign = await assertTenantScopedEntity(EXAM_CAMPAIGN_UID, payload.campaign, tenantId, 'campaign');
  const slot = await assertTenantScopedEntity(EXAM_SLOT_UID, payload.slot, tenantId, 'slot');
  const subject = await assertTenantScopedEntity(SUBJECT_UID, payload.subject, tenantId, 'subject');

  if (slot.campaign && String(slot.campaign.id) !== String(campaign.id)) {
    throw new Error('slot must belong to the selected campaign');
  }

  return { campaign, slot, subject };
}

async function validateCloneSourceReadyForDraft(source: any, tenantId: number | string) {
  const campaign = await assertTenantScopedEntity(EXAM_CAMPAIGN_UID, source.campaign, tenantId, 'campaign');
  const slot = await assertTenantScopedEntity(EXAM_SLOT_UID, source.slot, tenantId, 'slot');
  const subject = await assertTenantScopedEntity(SUBJECT_UID, source.subject, tenantId, 'subject');

  if (slot.campaign && String(slot.campaign.id) !== String(campaign.id)) {
    throw new Error('slot must belong to the selected campaign');
  }

  if (String(source.subject?.id || source.subject) !== String(subject.id)) {
    throw new Error('subject must remain valid for the cloned session');
  }

  return { campaign, slot, subject };
}

async function validateAndCreateClone(source: any, tenantId: number | string, count: number) {
  const { campaign, slot, subject } = await validateCloneSourceReadyForDraft(source, tenantId);
  const plan = await buildClonePlan(source, tenantId, count);
  const createdSessions: any[] = [];
  const basePayload: any = {
    tenant: tenantId,
    campaign: campaign.id,
    slot: slot.id,
    subject: subject.id,
    durationMinutes: Number(source.durationMinutes || 60),
    startAt: source.startAt || null,
    endAt: source.endAt || null,
    instructions: source.instructions || null,
    settings: source.settings || null,
    status: 'draft',
    assessment: null,
    assessmentVersion: null,
    snapshot: null,
    snapshotCompletedAt: null,
    snapshotLockedBy: null,
    lockedForExecution: false,
  };

  for (const item of plan) {
    const created = await strapi.entityService.create(ASSESSMENT_SESSION_UID as any, {
      data: ({
        ...basePayload,
        code: item.code,
        name: item.name,
      } as any),
    });
    createdSessions.push(created);
  }

  return createdSessions;
}

async function validateSessionPayload(payload: SessionPayload, tenantId: number | string) {
  ensureValidation(Boolean(payload?.campaign), 'campaign is required');
  ensureValidation(Boolean(payload?.slot), 'slot is required');
  ensureValidation(Boolean(payload?.subject), 'subject is required');
  ensureValidation(Boolean(payload?.code), 'code is required');
  ensureValidation(Boolean(payload?.name), 'name is required');
  ensureValidation(Number(payload?.durationMinutes || 0) > 0, 'durationMinutes must be greater than zero');

  const campaign = await assertTenantScopedEntity(EXAM_CAMPAIGN_UID, payload.campaign, tenantId, 'campaign');
  const slot = await assertTenantScopedEntity(EXAM_SLOT_UID, payload.slot, tenantId, 'slot');
  const subject = await assertTenantScopedEntity(SUBJECT_UID, payload.subject, tenantId, 'subject');

  if (slot.campaign && String(slot.campaign.id) !== String(campaign.id)) {
    throw new Error('slot must belong to the selected campaign');
  }

  let assessment = null;
  let assessmentVersion = null;

  if (payload?.assessment) {
    assessment = await assertTenantScopedEntity(ASSESSMENT_UID, payload.assessment, tenantId, 'assessment');
    ensureValidation(assessment && assessment.subject && String(assessment.subject.id) === String(subject.id), 'assessment must belong to the selected subject');
  }

  if (payload?.assessmentVersion) {
    assessmentVersion = await strapi.db.query(ASSESSMENT_VERSION_UID).findOne({
      where: mergeTenantWhere(whereByParam(payload.assessmentVersion), tenantId),
      populate: {
        assessment: { populate: ['subject'] },
        sections: { populate: { questions: { populate: { question: { populate: ['options'] } } } } },
      },
    });

    ensureValidation(assessmentVersion, 'assessmentVersion is invalid');

    const versionAssessment = assessmentVersion.assessment || null;
    if (assessment && versionAssessment && String(versionAssessment.id) !== String(assessment.id)) {
      throw new Error('assessmentVersion must belong to the selected assessment');
    }
    if (!assessment && versionAssessment) {
      assessment = await assertTenantScopedEntity(ASSESSMENT_UID, versionAssessment.id, tenantId, 'assessment');
    }

    if (assessment && assessment.subject && String(assessment.subject.id) !== String(subject.id)) {
      throw new Error('assessment must belong to the selected subject');
    }

    ensureVersionIsEligibleForSession(assessmentVersion, assessment, subject, { allowDraft: true });
  }

  const status = String(payload?.status || 'draft').toLowerCase();
  if (status === 'ready') {
    ensureValidation(Boolean(assessment), 'assessment is required to mark a session ready');
    ensureValidation(Boolean(assessmentVersion), 'assessmentVersion is required to mark a session ready');
  }

  return { campaign, slot, subject, assessment, assessmentVersion };
}

async function resolveFormSourceEntities(form: any, tenantId: number | string, trx?: any) {
  const assessmentRef = form?.assessment?.id ?? form?.assessment?.documentId ?? form?.assessment ?? null;
  const versionRef = form?.assessmentVersion?.id ?? form?.assessmentVersion?.documentId ?? form?.assessmentVersion ?? null;

  const assessment = assessmentRef
    ? await strapi.db.query(ASSESSMENT_UID).findOne({
      where: mergeTenantWhere(whereByParam(assessmentRef), tenantId),
      populate: ['subject'],
      transacting: trx,
    } as any)
    : null;

  const version = versionRef
    ? await strapi.db.query(ASSESSMENT_VERSION_UID).findOne({
      where: mergeTenantWhere(whereByParam(versionRef), tenantId),
      populate: {
        assessment: { populate: ['subject'] },
        sections: { populate: { questions: { populate: { question: { populate: ['options'] } } } } },
      },
      transacting: trx,
    } as any)
    : null;

  return { assessment, version };
}

export default factories.createCoreService(ASSESSMENT_SESSION_UID as any, () => ({
  async getSessionById(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }

    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const sessionRef = resolveSessionRef(ctx);
    const where = mergeTenantWhere(whereByParam(sessionRef), tenantId);
    const session = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
      where,
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion', 'tenant'],
    });

    if (!session) {
      throw new Error('Session not found');
    }

    return session;
  },

  async listSessions(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }

    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const query = ctx.request?.query || ctx.query || {};
    const baseWhere: Record<string, any> = {};

    const campaignRef = query.campaign ?? query.campaignId;
    const slotRef = query.slot ?? query.slotId;
    const subjectRef = query.subject ?? query.subjectId;

    if (campaignRef) {
      const filter = toRelationFilter(campaignRef);
      if (filter) baseWhere.campaign = filter;
    }
    if (slotRef) {
      const filter = toRelationFilter(slotRef);
      if (filter) baseWhere.slot = filter;
    }
    if (subjectRef) {
      const filter = toRelationFilter(subjectRef);
      if (filter) baseWhere.subject = filter;
    }
    if (query.status) {
      baseWhere.status = String(query.status).toLowerCase();
    }
    if (query.code) {
      baseWhere.code = { $containsi: String(query.code) };
    }

    const where = mergeTenantWhere(baseWhere, tenantId);
    return strapi.db.query(ASSESSMENT_SESSION_UID).findMany({
      where,
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion'],
      orderBy: [{ startAt: 'asc' }, { createdAt: 'desc' }],
    });
  },

  async listExamForms(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const sessionRef = resolveSessionRef(ctx);
    if (!sessionRef && sessionRef !== 0) {
      throw new Error('Session id is required');
    }

    const session = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
      where: mergeTenantWhere(whereByParam(sessionRef), tenantId),
      select: ['id', 'status'],
    });
    if (!session) {
      throw new Error('Session not found');
    }

    const sessionId = Number(session.id || 0);
    const rows = await strapi.db.query('api::session-exam-form.session-exam-form').findMany({
      where: mergeTenantWhere({ assessmentSession: sessionId }, tenantId),
      populate: ['assessment', 'assessmentVersion'],
      orderBy: [{ createdAt: 'desc' }],
    });

    return rows || [];
  },

  async checkExamForms(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const sessionRef = resolveSessionRef(ctx);
    if (!sessionRef && sessionRef !== 0) {
      throw new Error('Session id is required');
    }

    const session = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
      where: mergeTenantWhere(whereByParam(sessionRef), tenantId),
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion'],
    });
    if (!session) {
      throw new Error('Session not found');
    }

    const sessionId = Number(session.id || 0);
    const forms = await strapi.db.query('api::session-exam-form.session-exam-form').findMany({
      where: mergeTenantWhere({ assessmentSession: sessionId }, tenantId),
      populate: ['assessment', 'assessmentVersion'],
      orderBy: [{ createdAt: 'desc' }],
    });

    const errors: string[] = [];
    const warnings: string[] = [];
    let totalQuestions = 0;
    let totalPoints = 0;
    let totalDuration = 0;
    const summaries: Array<Record<string, any>> = [];

    if (!forms || forms.length === 0) {
      return { valid: false, errors: ['Phải có ít nhất một đề trong bộ đề.'], warnings: [], forms: summaries, sessionId };
    }

    const draftVersions: string[] = [];
    for (const form of forms) {
      const { assessment: formAssessment, version: formVersion } = await resolveFormSourceEntities(form, tenantId);
      const version = formVersion;
      const assessment = formAssessment || formVersion?.assessment || null;
      const subject = session.subject;
      if (!version || !assessment) {
        errors.push('Một đề thiếu thông tin Assessment hoặc Assessment Version.');
        continue;
      }
      if (String(version?.assessment?.id ?? version?.assessment?.documentId ?? '') !== String(assessment?.id ?? assessment?.documentId ?? '')) {
        errors.push(`Version ${version.title || version.code || 'không tên'} không thuộc Assessment đã liên kết.`);
        continue;
      }
      if (!subject || String(subject.id ?? subject.documentId ?? '') !== String(assessment.subject?.id ?? assessment.subject?.documentId ?? '')) {
        errors.push(`Đề ${version.title || version.code || 'không tên'} không thuộc môn của phiên.`);
        continue;
      }
      try {
        ensureVersionIsEligibleForSession(version, assessment, subject, { allowDraft: true });
      } catch (error: any) {
        errors.push(error?.message || 'Version có dữ liệu không đủ điều kiện sử dụng.');
        continue;
      }

      if (String(version?.versionStatus || '').toLowerCase() === 'draft') {
        draftVersions.push(version.code || version.title || `ID ${version.id}`);
      }

      const snapshot = buildAssessmentSessionSnapshot(version, {
        campaign: session.campaign,
        slot: session.slot,
        subject,
        assessment,
      });
      if (!snapshot || !isSnapshotComplete(snapshot)) {
        errors.push(`Đề ${version.title || version.code || 'không tên'} thiếu dữ liệu snapshot hoặc cấu trúc không hợp lệ.`);
        continue;
      }

      const sections = Array.isArray(snapshot.sections) ? snapshot.sections : [];
      let questions = 0;
      let points = 0;
      for (const section of sections) {
        questions += Array.isArray(section?.questions) ? section.questions.length : 0;
        for (const question of (section?.questions || [])) {
          points += Number(question?.points || 0);
        }
      }

      totalQuestions += questions;
      totalPoints += points;
      totalDuration += Number(version.durationMinutes || 0);
      summaries.push({
        id: form.id,
        assessmentId: assessment.id,
        versionId: version.id,
        title: version.title || assessment.name || 'Đề thi',
        code: version.code || assessment.code || '',
        versionStatus: version.versionStatus || 'draft',
        sectionCount: sections.length,
        questionCount: questions,
        totalPoints: points,
        durationMinutes: Number(version.durationMinutes || 0),
      });
    }

    const uniqueDurations = [...new Set(summaries.map((summary) => Number(summary.durationMinutes || 0)))];
    if (uniqueDurations.length > 1) {
      warnings.push('Các đề trong phiên có thời lượng khác nhau.');
    }

    const uniquePointTotals = [...new Set(summaries.map((summary) => Number(summary.totalPoints || 0)))];
    if (uniquePointTotals.length > 1) {
      warnings.push('Các đề trong phiên có tổng điểm khác nhau.');
    }

    const uniqueQuestionCounts = [...new Set(summaries.map((summary) => Number(summary.questionCount || 0)))];
    if (uniqueQuestionCounts.length > 1) {
      warnings.push('Các đề trong phiên có số câu hỏi khác nhau.');
    }
    if (draftVersions.length > 0) {
      warnings.push(`Bộ đề đang chứa version ở trạng thái Bản nháp: ${draftVersions.join(', ')}. Hệ thống sẽ chốt snapshot theo dữ liệu hiện tại tại thời điểm chốt.`);
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      forms: summaries,
      draftVersions,
      sessionId,
      totalQuestions,
      totalPoints,
      totalDuration,
    };
  },

  async finalizeExamForms(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const sessionRef = resolveSessionRef(ctx);
    if (!sessionRef && sessionRef !== 0) {
      throw new Error('Session id is required');
    }

    const session = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
      where: mergeTenantWhere(whereByParam(sessionRef), tenantId),
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion'],
    });
    if (!session) throw new Error('Session not found');
    const sessionId = Number(session.id || 0);
    if (session.status !== 'draft') throw new Error('Only draft sessions can finalize exam forms');

    const forms = await strapi.db.query('api::session-exam-form.session-exam-form').findMany({
      where: mergeTenantWhere({ assessmentSession: sessionId }, tenantId),
      populate: ['assessment', 'assessmentVersion'],
      orderBy: [{ createdAt: 'asc' }],
    });
    if (!forms || forms.length === 0) throw new Error('Phiên thi phải có ít nhất một đề trước khi chốt bộ đề.');

    const validation = await this.checkExamForms(ctx);
    if (!validation.valid) {
      throw new Error((validation.errors || ['Bộ đề chưa hợp lệ']).join('; '));
    }

    const finalizedForms = await strapi.db.transaction(async ({ trx }: any) => {
      const snapshots: any[] = [];
      for (const form of forms) {
        const { assessment: formAssessment, version: formVersion } = await resolveFormSourceEntities(form, tenantId, trx);
        const version = formVersion;
        const assessment = formAssessment || formVersion?.assessment || null;
        if (!version || !assessment) {
          throw new Error('Không thể tải dữ liệu Assessment/Version nguồn khi chốt bộ đề.');
        }
        ensureVersionIsEligibleForSession(version, assessment, session.subject, { allowDraft: true });

        const quality = assessVersionQuality({
          ...version,
          assessment: {
            ...assessment,
            subject: assessment.subject || session.subject,
          },
        }, tenantId);
        if (!quality.canUseForExam) {
          throw new Error((quality.errors || []).map((issue: any) => issue.message).join('; ') || 'Đề không đủ điều kiện chốt');
        }

        const snapshot = buildAssessmentSessionSnapshot(version, {
          campaign: session.campaign,
          slot: session.slot,
          subject: session.subject,
          assessment,
        });
        if (!snapshot || !isSnapshotComplete(snapshot)) {
          throw new Error(`Snapshot for ${version?.code || 'assessment'} is incomplete`);
        }

        const snapshotHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
        const updated = await strapi.db.query('api::session-exam-form.session-exam-form').update({
          where: { id: form.id },
          data: {
            status: 'locked',
            snapshot,
            snapshotHash,
            snapshotCompletedAt: new Date().toISOString(),
            metadata: {
              ...(form.metadata || {}),
              finalizedByUserId: authUser.id,
              snapshotHash,
            },
          },
          transacting: trx,
        } as any);
        snapshots.push(updated);
      }

      const nextSession = await strapi.db.query(ASSESSMENT_SESSION_UID).update({
        where: { id: sessionId },
        data: {
          status: 'ready',
          snapshot: snapshots.map((item) => ({
            id: item.id,
            snapshotHash: item.snapshotHash,
            snapshot: item.snapshot,
          })),
          snapshotCompletedAt: new Date().toISOString(),
          snapshotLockedBy: authUser.id,
          lockedForExecution: true,
        },
        transacting: trx,
      } as any);

      return { session: nextSession, forms: snapshots };
    });

    return finalizedForms;
  },

  async previewApplyExamForms(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    cleanupApplyPreviewCache();
    const sessionRef = resolveSessionRef(ctx);
    const sourceSession = await findSessionWithRelationsByRef(sessionRef, tenantId);
    if (!sourceSession) {
      throw new Error('Session not found');
    }

    const sourceForms = await loadSessionExamForms(Number(sourceSession.id), tenantId);
    if (!sourceForms || sourceForms.length === 0) {
      throw new Error('Phiên nguồn chưa có bộ đề để áp dụng.');
    }

    const payload = normalizePayload(ctx.request?.body ?? ctx.body ?? {});
    const targetSessionIds = Array.from(toIdSet(
      Array.isArray(payload.targetSessionIds) ? payload.targetSessionIds : (Array.isArray(payload.targetIds) ? payload.targetIds : []),
    ));
    if (targetSessionIds.length === 0) {
      throw new Error('Vui lòng chọn ít nhất một phiên đích.');
    }

    const targetSessions = await strapi.db.query(ASSESSMENT_SESSION_UID).findMany({
      where: mergeTenantWhere({ id: { $in: targetSessionIds } }, tenantId),
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion', 'tenant'],
    });
    const targetById = new Map((targetSessions || []).map((item: any) => [Number(item.id), item]));

    const sourceSignature = makeExamFormVersionSignature(sourceForms);
    const sourceVersionIds = sourceForms.map((item: any) => Number(item?.assessmentVersion?.id || 0)).filter((id: number) => id > 0);

    const targets: Array<Record<string, any>> = [];
    for (const targetSessionId of targetSessionIds) {
      if (Number(targetSessionId) === Number(sourceSession.id)) {
        targets.push({
          targetSessionId: Number(targetSessionId),
          decision: 'BLOCKED',
          reasons: ['Không thể chọn chính phiên nguồn làm phiên đích.'],
          session: {
            id: Number(sourceSession.id),
            code: sourceSession.code || '',
            name: sourceSession.name || '',
            status: sourceSession.status || 'draft',
            subject: sourceSession.subject,
            campaign: sourceSession.campaign,
          },
          currentVersionIds: sourceVersionIds,
          currentFormCount: sourceForms.length,
          currentSignature: sourceSignature,
        });
        continue;
      }

      const targetSession = targetById.get(Number(targetSessionId));
      const classified = await classifyTargetSessionForApply({
        sourceSession,
        sourceForms,
        targetSession,
        tenantId,
      });

      const currentVersionIds = (classified.currentForms || [])
        .map((item: any) => Number(item?.assessmentVersion?.id || 0))
        .filter((id: number) => id > 0);
      const sourceVersionSet = new Set(sourceVersionIds);
      const currentVersionSet = new Set(currentVersionIds);
      const toAdd = sourceVersionIds.filter((versionId: number) => !currentVersionSet.has(versionId));
      const toRemove = currentVersionIds.filter((versionId: number) => !sourceVersionSet.has(versionId));

      targets.push({
        targetSessionId: Number(targetSessionId),
        decision: classified.decision,
        reasons: classified.reasons || [],
        session: targetSession ? {
          id: Number(targetSession.id),
          code: targetSession.code || '',
          name: targetSession.name || '',
          status: targetSession.status || 'draft',
          subject: targetSession.subject,
          campaign: targetSession.campaign,
        } : null,
        currentVersionIds,
        currentFormCount: (classified.currentForms || []).length,
        currentSignature: classified.currentSignature || '[]',
        change: {
          addCount: toAdd.length,
          removeCount: toRemove.length,
          toAdd,
          toRemove,
        },
      });
    }

    const summary = {
      totalTargets: targets.length,
      apply: targets.filter((item) => item.decision === 'APPLY').length,
      skip: targets.filter((item) => item.decision === 'SKIP').length,
      replace: targets.filter((item) => item.decision === 'REPLACE').length,
      blocked: targets.filter((item) => item.decision === 'BLOCKED').length,
    };

    const previewToken = createHash('sha256')
      .update(`${tenantId}:${sourceSession.id}:${Date.now()}:${Math.random()}`)
      .digest('hex');
    const createdAt = Date.now();
    APPLY_EXAM_FORMS_PREVIEW_CACHE.set(previewToken, {
      createdAt,
      tenantId: String(tenantId),
      sourceSessionId: Number(sourceSession.id),
      sourceSignature,
      targetItems: targets.map((item) => ({
        targetSessionId: Number(item.targetSessionId),
        decision: item.decision,
        currentSignature: item.currentSignature || '[]',
      })),
    });

    return {
      previewToken,
      expiresAt: new Date(createdAt + APPLY_EXAM_FORMS_PREVIEW_TTL_MS).toISOString(),
      source: {
        id: Number(sourceSession.id),
        code: sourceSession.code || '',
        name: sourceSession.name || '',
        status: sourceSession.status || 'draft',
        subject: sourceSession.subject,
        campaign: sourceSession.campaign,
        forms: sourceForms.map((item: any) => ({
          id: Number(item.id),
          assessmentId: Number(item?.assessment?.id || 0),
          assessmentVersionId: Number(item?.assessmentVersion?.id || 0),
          code: item?.assessmentVersion?.code || item?.assessment?.code || '',
          title: item?.assessmentVersion?.title || item?.assessment?.name || '',
          questionCount: Number(item?.assessmentVersion?.questionCount || item?.assessmentVersion?.questionsCount || 0),
          totalPoints: Number(item?.assessmentVersion?.totalPoints || item?.assessmentVersion?.points || 0),
          durationMinutes: Number(item?.assessmentVersion?.durationMinutes || 0),
          versionStatus: item?.assessmentVersion?.versionStatus || 'draft',
        })),
      },
      summary,
      targets,
    };
  },

  async confirmApplyExamForms(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    cleanupApplyPreviewCache();
    const payload = normalizePayload(ctx.request?.body ?? ctx.body ?? {});
    const previewToken = String(payload.previewToken || '').trim();
    if (!previewToken) {
      throw new Error('previewToken is required.');
    }

    const preview = APPLY_EXAM_FORMS_PREVIEW_CACHE.get(previewToken);
    if (!preview) {
      throw new Error('Preview token không hợp lệ hoặc đã hết hạn.');
    }
    if (Date.now() - Number(preview.createdAt || 0) > APPLY_EXAM_FORMS_PREVIEW_TTL_MS) {
      APPLY_EXAM_FORMS_PREVIEW_CACHE.delete(previewToken);
      throw new Error('Preview token đã hết hạn. Vui lòng preview lại.');
    }
    if (String(preview.tenantId) !== String(tenantId)) {
      throw new Error('Preview token không thuộc tenant hiện tại.');
    }

    const sourceSessionRef = resolveSessionRef(ctx);
    const sourceSession = await findSessionWithRelationsByRef(sourceSessionRef, tenantId);
    if (!sourceSession) {
      throw new Error('Session not found');
    }
    if (Number(sourceSession.id) !== Number(preview.sourceSessionId)) {
      throw new Error('Preview token không khớp với phiên nguồn hiện tại.');
    }

    const sourceForms = await loadSessionExamForms(Number(sourceSession.id), tenantId);
    if (!sourceForms || sourceForms.length === 0) {
      throw new Error('Phiên nguồn không còn bộ đề để áp dụng.');
    }
    const sourceSignature = makeExamFormVersionSignature(sourceForms);
    if (sourceSignature !== preview.sourceSignature) {
      throw new Error('Bộ đề của phiên nguồn đã thay đổi sau preview. Vui lòng preview lại.');
    }

    const confirmedReplaceIds = toIdSet(
      Array.isArray(payload.confirmedReplaceSessionIds) ? payload.confirmedReplaceSessionIds : [],
    );
    const targetIds = preview.targetItems
      .map((item: any) => Number(item?.targetSessionId || 0))
      .filter((id: number) => id > 0);

    const targetSessions = await strapi.db.query(ASSESSMENT_SESSION_UID).findMany({
      where: mergeTenantWhere({ id: { $in: targetIds } }, tenantId),
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion', 'tenant'],
    });
    const targetById = new Map((targetSessions || []).map((item: any) => [Number(item.id), item]));

    const results: Array<Record<string, any>> = [];
    for (const targetItem of preview.targetItems) {
      const targetSessionId = Number(targetItem?.targetSessionId || 0);
      const previewDecision = String(targetItem?.decision || 'BLOCKED').toUpperCase();
      const targetSession = targetById.get(targetSessionId);

      if (!targetSession) {
        results.push({
          targetSessionId,
          result: 'FAILED',
          message: 'Không tìm thấy phiên đích hoặc phiên không thuộc tenant hiện tại.',
        });
        continue;
      }

      const classified = await classifyTargetSessionForApply({
        sourceSession,
        sourceForms,
        targetSession,
        tenantId,
      });
      if (classified.decision === 'BLOCKED') {
        results.push({
          targetSessionId,
          result: 'BLOCKED',
          message: (classified.reasons || ['Phiên đích không hợp lệ.']).join('; '),
        });
        continue;
      }

      if (String(classified.currentSignature || '[]') !== String(targetItem.currentSignature || '[]')) {
        results.push({
          targetSessionId,
          result: 'FAILED',
          message: 'Bộ đề của phiên đích đã thay đổi sau preview. Vui lòng preview lại.',
        });
        continue;
      }

      if (previewDecision === 'REPLACE' && !confirmedReplaceIds.has(targetSessionId)) {
        results.push({
          targetSessionId,
          result: 'FAILED',
          message: 'Phiên REPLACE chưa được xác nhận thay thế.',
        });
        continue;
      }

      if (classified.decision === 'SKIP') {
        results.push({
          targetSessionId,
          result: 'SKIPPED',
          message: 'Phiên đã có cùng bộ đề với phiên nguồn.',
        });
        continue;
      }

      if (!['APPLY', 'REPLACE'].includes(classified.decision)) {
        results.push({
          targetSessionId,
          result: 'FAILED',
          message: 'Dữ liệu phiên đích đã thay đổi. Vui lòng preview lại.',
        });
        continue;
      }

      await strapi.db.transaction(async ({ trx }: any) => {
        const latestTarget = await findSessionWithRelationsByRef(targetSessionId, tenantId, trx);
        if (!latestTarget) {
          throw new Error('Không tìm thấy phiên đích.');
        }
        const latestClassified = await classifyTargetSessionForApply({
          sourceSession,
          sourceForms,
          targetSession: latestTarget,
          tenantId,
        });
        if (!['APPLY', 'REPLACE', 'SKIP'].includes(latestClassified.decision)) {
          throw new Error((latestClassified.reasons || ['Phiên đích không hợp lệ.']).join('; '));
        }

        const existingForms = await loadSessionExamForms(Number(latestTarget.id), tenantId, trx);
        for (const existingForm of existingForms || []) {
          await strapi.db.query(SESSION_EXAM_FORM_UID).delete({
            where: { id: existingForm.id },
            transacting: trx,
          } as any);
        }

        for (const sourceForm of sourceForms) {
          await strapi.db.query(SESSION_EXAM_FORM_UID).create({
            data: {
              tenant: tenantId,
              assessmentSession: latestTarget.id,
              assessment: sourceForm?.assessment?.id || null,
              assessmentVersion: sourceForm?.assessmentVersion?.id || null,
              status: 'draft',
              metadata: {
                ...(sourceForm?.metadata || {}),
                appliedFromSessionId: Number(sourceSession.id),
                appliedFromSessionCode: sourceSession.code || null,
                appliedByUserId: authUser.id,
                appliedAt: new Date().toISOString(),
              },
            },
            transacting: trx,
          } as any);
        }
      });

      results.push({
        targetSessionId,
        result: previewDecision === 'REPLACE' ? 'REPLACED' : 'APPLIED',
        message: previewDecision === 'REPLACE' ? 'Đã thay thế bộ đề theo phiên nguồn.' : 'Đã áp dụng bộ đề theo phiên nguồn.',
      });
    }

    APPLY_EXAM_FORMS_PREVIEW_CACHE.delete(previewToken);
    return {
      sourceSessionId: Number(sourceSession.id),
      results,
      summary: {
        applied: results.filter((item) => item.result === 'APPLIED').length,
        replaced: results.filter((item) => item.result === 'REPLACED').length,
        skipped: results.filter((item) => item.result === 'SKIPPED').length,
        blocked: results.filter((item) => item.result === 'BLOCKED').length,
        failed: results.filter((item) => item.result === 'FAILED').length,
      },
    };
  },

  async createSession(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const payload = normalizeSessionRequestPayload(ctx.request?.body ?? ctx.body ?? {}) as Record<string, any>;
    const nextStatus = String(payload.status || 'draft').toLowerCase();
    if (nextStatus && nextStatus !== 'draft' && nextStatus !== 'ready') {
      throw new Error('Only draft and ready statuses are supported in Phase 1');
    }

    const { campaign, slot, subject, assessment, assessmentVersion } = await validateSessionPayload(payload as SessionPayload, tenantId);

    let snapshot = null;
    if (nextStatus === 'ready') {
      snapshot = buildAssessmentSessionSnapshot(assessmentVersion, { campaign, slot, subject, assessment });
      ensureValidation(isSnapshotComplete(snapshot), 'Session snapshot is incomplete and the session cannot be marked ready');
    }

    const created = await strapi.entityService.create(ASSESSMENT_SESSION_UID as any, {
      data: {
        tenant: tenantId,
        campaign: campaign.id,
        slot: slot.id,
        subject: subject.id,
        assessment: assessment?.id || null,
        assessmentVersion: assessmentVersion?.id || null,
        code: payload.code,
        name: payload.name,
        status: nextStatus,
        durationMinutes: Number(payload.durationMinutes),
        startAt: payload.startAt || null,
        endAt: payload.endAt || null,
        instructions: payload.instructions || null,
        examLocation: payload.examLocation || null,
        roomCode: payload.roomCode || null,
        roomName: payload.roomName || null,
        roomCapacity: payload.roomCapacity ? Number(payload.roomCapacity) : null,
        settings: payload.settings && typeof payload.settings === 'object'
          ? payload.settings
          : null,
        snapshot: nextStatus === 'ready' ? snapshot : null,
        snapshotCompletedAt: nextStatus === 'ready' ? new Date().toISOString() : null,
        snapshotLockedBy: nextStatus === 'ready' ? authUser.id : null,
        lockedForExecution: nextStatus === 'ready',
      } as any,
    });

    return created;
  },

  async updateSession(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const sessionRef = resolveSessionRef(ctx);
    const current = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
      where: mergeTenantWhere(whereByParam(sessionRef), tenantId),
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion'],
    });

    if (!current) {
      throw new Error('Session not found');
    }

    const sessionId = Number(current.id || 0);

    const incoming = normalizeSessionRequestPayload(ctx.request?.body ?? ctx.body ?? {}) as Record<string, any>;
    const nextStatus = String(incoming.status ?? current.status ?? '').toLowerCase();
    if (current.status === 'ready' && incoming.snapshot !== undefined) {
      throw new Error('Snapshot is immutable after it has been locked');
    }
    if (current.status === 'ready' && nextStatus === 'ready') {
      throw new Error('Session is already locked in ready state');
    }
    if (current.status === 'ready' && incoming.status && incoming.status !== 'ready') {
      throw new Error('Only draft and ready are supported in Phase 1');
    }

    if (nextStatus && nextStatus !== 'draft' && nextStatus !== 'ready') {
      throw new Error('Only draft and ready statuses are supported in Phase 1');
    }

    if (current.status !== nextStatus && nextStatus && !validateStatusTransition(current.status, nextStatus)) {
      throw new Error('Invalid session status transition');
    }

    const merged = { ...current, ...incoming };
    const validation = await validateSessionPayload(merged as SessionPayload, tenantId);

    let snapshot = current.snapshot || null;
    if (nextStatus === 'ready' && (!current.snapshot || incoming.status === 'ready')) {
      snapshot = buildAssessmentSessionSnapshot(validation.assessmentVersion, {
        campaign: validation.campaign,
        slot: validation.slot,
        subject: validation.subject,
        assessment: validation.assessment,
      });
      if (!isSnapshotComplete(snapshot)) {
        throw new Error('Session snapshot is incomplete and cannot be locked for ready state');
      }
    }

    return strapi.entityService.update(ASSESSMENT_SESSION_UID as any, sessionId, {
      data: {
        ...incoming,
        tenant: tenantId,
        assessment: validation.assessment?.id || null,
        assessmentVersion: validation.assessmentVersion?.id || null,
        subject: validation.subject?.id || current.subject?.id || null,
        slot: validation.slot?.id || current.slot?.id || null,
        campaign: validation.campaign?.id || current.campaign?.id || null,
        examLocation: incoming.examLocation ?? current.examLocation ?? null,
        roomCode: incoming.roomCode ?? current.roomCode ?? null,
        roomName: incoming.roomName ?? current.roomName ?? null,
        roomCapacity: incoming.roomCapacity !== undefined ? (Number(incoming.roomCapacity) > 0 ? Number(incoming.roomCapacity) : null) : current.roomCapacity ?? null,
        settings: incoming.settings
          ? { ...(current.settings && typeof current.settings === 'object' ? current.settings : {}), ...incoming.settings }
          : current.settings || null,
        snapshot: nextStatus === 'ready' ? snapshot : current.snapshot || null,
        snapshotCompletedAt: nextStatus === 'ready' ? (current.snapshotCompletedAt || new Date().toISOString()) : current.snapshotCompletedAt || null,
        snapshotLockedBy: nextStatus === 'ready' ? (current.snapshotLockedBy || authUser.id) : current.snapshotLockedBy || null,
        lockedForExecution: nextStatus === 'ready' ? true : false,
      } as any,
    });
  },

  async cloneSession(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const { source, count, idempotencyKey } = await validateCloneRequest(ctx, tenantId);
    const cacheKey = getCloneCacheKey(tenantId, source.id, idempotencyKey);
    const cached = CLONE_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CLONE_CACHE_TTL_MS) {
      return cached.result;
    }

    const created = await validateAndCreateClone(source, tenantId, count);
    const result = Array.isArray(created) ? created : [created];
    CLONE_CACHE.set(cacheKey, { timestamp: Date.now(), result });
    setTimeout(() => CLONE_CACHE.delete(cacheKey), CLONE_CACHE_TTL_MS);
    return result;
  },

  async markReady(ctx: any) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      throw new Error('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      throw new Error('You do not have access to this tenant');
    }

    const sessionRef = resolveSessionRef(ctx);
    const session = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
      where: mergeTenantWhere(whereByParam(sessionRef), tenantId),
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion'],
    });

    if (!session) {
      throw new Error('Session not found');
    }

    const sessionId = Number(session.id || 0);

    if (session.status === 'ready') {
      return session;
    }

    if (!session.assessment || !session.assessmentVersion) {
      throw new Error('Assessment and assessmentVersion are required before a session can be marked ready. This step is deferred until the exam package workflow is implemented.');
    }

    if (!validateStatusTransition(String(session.status || 'draft').toLowerCase(), 'ready')) {
      throw new Error('Invalid status transition');
    }

    const snapshot = buildAssessmentSessionSnapshot(session.assessmentVersion, {
      campaign: session.campaign,
      slot: session.slot,
      subject: session.subject,
      assessment: session.assessment,
    });

    if (!isSnapshotComplete(snapshot)) {
      throw new Error('Session snapshot is incomplete and cannot be locked for ready state');
    }

    return strapi.entityService.update(ASSESSMENT_SESSION_UID as any, sessionId, {
      data: {
        status: 'ready',
        snapshot,
        snapshotCompletedAt: new Date().toISOString(),
        snapshotLockedBy: authUser.id,
        lockedForExecution: true,
      } as any,
    });
  },
}));
