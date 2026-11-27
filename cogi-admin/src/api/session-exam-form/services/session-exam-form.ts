import { factories } from '@strapi/strapi';
import { mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';
import { validateAssessmentSubjectMatch } from '../../../utils/exam-session-workflow';

const SESSION_EXAM_FORM_UID = 'api::session-exam-form.session-exam-form';
const ASSESSMENT_SESSION_UID = 'api::assessment-session.assessment-session';
const ASSESSMENT_UID = 'api::assessment.assessment';
const ASSESSMENT_VERSION_UID = 'api::assessment-version.assessment-version';
const SESSION_EXAM_ASSIGNMENT_UID = 'api::session-exam-assignment.session-exam-assignment';
const USER_TENANT_UID = 'api::user-tenant.user-tenant';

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
    where: { user: userId, tenant: tenantId, userTenantStatus: 'active' },
    select: ['id'],
  });
  return Boolean(membership?.id);
}

function unwrapRequestData(input: unknown) {
  if (!input || typeof input !== 'object') return {};
  const record = input as Record<string, unknown>;
  if ('data' in record && record.data && typeof record.data === 'object' && !Array.isArray(record.data)) {
    return record.data as Record<string, unknown>;
  }
  return record;
}

function normalizeRef(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') {
    if ('id' in value && value.id !== undefined) return value.id;
    if ('documentId' in value && value.documentId) return value.documentId;
  }
  return value;
}

function extractId(value: unknown): number | null {
  const ref = normalizeRef(value);
  const parsed = Number(ref);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

async function findSessionByRef(sessionRef: unknown, tenantId: number | string) {
  const ref = normalizeRef(sessionRef);
  if (ref === null || ref === undefined || ref === '') return null;
  const session = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
    where: mergeTenantWhere(whereByParam(ref), tenantId),
    populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion'],
  });
  return session;
}

async function findAssessmentVersionByRef(versionRef: unknown, tenantId: number | string) {
  const ref = normalizeRef(versionRef);
  if (ref === null || ref === undefined || ref === '') return null;
  const numericId = extractId(ref);
  const where = numericId ? mergeTenantWhere({ id: numericId }, tenantId) : mergeTenantWhere({ documentId: String(ref) }, tenantId);
  return strapi.db.query(ASSESSMENT_VERSION_UID).findOne({
    where,
    populate: { assessment: { populate: ['subject'] }, sections: { populate: { questions: { populate: { question: { populate: ['options'] } } } } } },
  });
}

async function findAssessmentByRef(assessmentRef: unknown, tenantId: number | string) {
  const ref = normalizeRef(assessmentRef);
  if (ref === null || ref === undefined || ref === '') return null;
  const numericId = extractId(ref);
  const where = numericId ? mergeTenantWhere({ id: numericId }, tenantId) : mergeTenantWhere({ documentId: String(ref) }, tenantId);
  return strapi.db.query(ASSESSMENT_UID).findOne({
    where,
    populate: ['subject'],
  });
}

function toNumber(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function getDbClientName() {
  try {
    const client = (strapi as any)?.db?.connection?.client?.config?.client;
    return String(client || '').toLowerCase();
  } catch {
    return '';
  }
}

async function lockSessionVersionPair(trx: any, sessionId: number, versionId: number) {
  const client = getDbClientName();
  if (!client.includes('postgres')) return;
  await trx.raw('SELECT pg_advisory_xact_lock(?, ?)', [Number(sessionId), Number(versionId)]);
}

async function validateExamFormRequest(payload: Record<string, any>, session: any, tenantId: number | string) {
  const assessmentRef = payload.assessment ?? payload.assessmentId ?? payload.assessmentDocumentId ?? null;
  const versionRef = payload.assessmentVersion ?? payload.assessmentVersionId ?? payload.assessmentVersionDocumentId ?? null;

  if (!assessmentRef) throw new Error('Assessment is required');
  if (!versionRef) throw new Error('Assessment version is required');
  if (!session?.subject) throw new Error('Session subject is required');

  const assessment = await findAssessmentByRef(assessmentRef, tenantId);
  if (!assessment) throw new Error('Assessment is invalid or outside this tenant');

  const version = await findAssessmentVersionByRef(versionRef, tenantId);
  if (!version) throw new Error('Assessment version is invalid or outside this tenant');

  if (String(assessment?.id ?? assessment?.documentId) !== String(version?.assessment?.id ?? version?.assessment)) {
    throw new Error('Assessment version must belong to the selected assessment');
  }

  const subjectValidation = validateAssessmentSubjectMatch(assessment, session.subject);
  if (!subjectValidation.valid) throw new Error(subjectValidation.reason);

  const versionStatus = String(version?.versionStatus || '').toLowerCase();
  if (versionStatus === 'retired') {
    throw new Error('Assessment version đã ngừng sử dụng và không thể thêm vào bộ đề.');
  }

  const existing = await strapi.db.query(SESSION_EXAM_FORM_UID).findOne({
    where: mergeTenantWhere({ assessmentSession: session.id, assessmentVersion: version.id }, tenantId),
    select: ['id'],
  });
  if (existing) {
    throw new Error('Assessment version already exists in this session exam form list');
  }

  return { assessment, version };
}

export default factories.createCoreService(SESSION_EXAM_FORM_UID as any, () => ({
  async createSessionExamForm(ctx: any, payloadOverride?: Record<string, any>) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) throw new Error('Unauthorized');
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) throw new Error('You do not have access to this tenant');

    const payload = unwrapRequestData(payloadOverride ?? ctx.request?.body ?? ctx.body ?? {});
    const sessionRef = payload.assessmentSession ?? payload.session ?? payload.sessionId ?? payload.assessment_session ?? null;
    const session = await findSessionByRef(sessionRef, tenantId);
    if (!session) throw new Error('Assessment session is invalid or outside this tenant');

    const { assessment, version } = await validateExamFormRequest(payload, session, tenantId);

    const created = await strapi.db.transaction(async ({ trx }: any) => {
      await lockSessionVersionPair(trx, Number(session.id), Number(version.id));

      const duplicate = await strapi.db.query(SESSION_EXAM_FORM_UID).findOne({
        where: mergeTenantWhere({ assessmentSession: session.id, assessmentVersion: version.id }, tenantId),
        select: ['id'],
        transacting: trx,
      } as any);
      if (duplicate?.id) {
        throw new Error('Assessment version already exists in this session exam form list');
      }

      return strapi.db.query(SESSION_EXAM_FORM_UID).create({
        data: {
          tenant: tenantId,
          assessmentSession: session.id,
          assessment: assessment.id,
          assessmentVersion: version.id,
          status: 'draft',
          metadata: {
            sourceSessionCode: session.code || null,
            sourceSessionName: session.name || null,
            createdByUserId: authUser.id,
            versionCode: version.code || null,
            versionTitle: version.title || null,
            versionStatus: version.versionStatus || null,
          },
        },
        transacting: trx,
      } as any);
    });

    return strapi.db.query(SESSION_EXAM_FORM_UID).findOne({
      where: { id: created.id },
      populate: ['assessmentSession', 'assessment', 'assessmentVersion'],
    });
  },

  async deleteSessionExamForm(ctx: any, tenantIdParam?: number | string) {
    const tenantId = tenantIdParam ?? resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) throw new Error('Unauthorized');
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) throw new Error('You do not have access to this tenant');

    const formId = Number(ctx.params?.id || 0);
    if (!formId) throw new Error('Session exam form is required');

    const existing = await strapi.db.query(SESSION_EXAM_FORM_UID).findOne({
      where: mergeTenantWhere({ id: formId }, tenantId),
      populate: ['assessmentSession'],
    });
    if (!existing) throw new Error('Session exam form not found');
    if (existing.assessmentSession?.status && existing.assessmentSession.status !== 'draft') {
      throw new Error('Only draft sessions can remove exam forms');
    }

    return strapi.db.transaction(async ({ trx }: any) => {
      if (getDbClientName().includes('postgres')) {
        await trx.raw('SELECT pg_advisory_xact_lock(?, ?)', [Number(existing.assessmentSession.id), 730017]);
      }

      const assignmentCount = await strapi.db.query(SESSION_EXAM_ASSIGNMENT_UID).count({
        where: mergeTenantWhere({ sessionExamForm: existing.id }, tenantId),
        transacting: trx,
      } as any);
      if (Number(assignmentCount || 0) > 0) {
        throw new Error(`Không thể gỡ đề vì đang có ${Number(assignmentCount)} thí sinh được gán đề này`);
      }

      await strapi.db.query(SESSION_EXAM_FORM_UID).delete({
        where: { id: existing.id },
        transacting: trx,
      } as any);
      return { id: existing.id, deleted: true };
    });
  },
}));
