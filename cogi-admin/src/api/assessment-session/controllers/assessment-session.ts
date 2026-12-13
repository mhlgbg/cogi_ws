import { factories } from '@strapi/strapi';
import { mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';
import {
  addSessionCandidateManual,
  confirmSessionCandidateImport,
  downloadSessionCandidateTemplate,
  listSessionCandidates,
  lookupLearnerForSessionCandidate,
  previewSessionCandidateImport,
  removeSessionCandidate,
} from '../services/session-candidate-management';
import { distributeExams, inspectExamDistribution, verifyExamDistribution } from '../services/exam-distribution';
import { finalizePreparedSession, inspectSessionFinalization } from '../services/exam-distribution';
import { closeExam as closeExamSession, executeSessionResultRescore, grantExamRetry, inspectOpenExam, inspectSessionAttemptReview, inspectSessionMonitoring, inspectSessionResultProcessing, inspectSessionResults, openExam as openExamSession, previewSessionResultRescore, publishSessionResults, regradeSessionPendingResults } from '../services/exam-distribution';
import { enterLearnerExamSession, getLearnerExamSession, listLearnerExamSessions } from '../services/learner-exam-session';

const ASSESSMENT_SESSION_UID = 'api::assessment-session.assessment-session';
const USER_TENANT_UID = 'api::user-tenant.user-tenant';

function respondServiceError(ctx: any, error: any, fallbackMessage: string) {
  const status = Number(error?.status || error?.statusCode || 0);
  const message = error?.message || fallbackMessage;
  if (status === 401) return ctx.unauthorized(message);
  if (status === 403) return ctx.forbidden(message);
  if (status === 409) return ctx.conflict ? ctx.conflict(message) : ctx.throw(409, message);
  return ctx.badRequest(message);
}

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

export default factories.createCoreController(ASSESSMENT_SESSION_UID as any, () => ({
  async find(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const rows = await service.listSessions(ctx);
    return { data: rows || [], meta: { tenantId } };
  },

  async findOne(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      return ctx.unauthorized('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      return ctx.forbidden('You do not have access to this tenant');
    }

    const row = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
      where: mergeTenantWhere(whereByParam(ctx.params?.id ?? ctx.params?.documentId), tenantId),
      populate: ['campaign', 'slot', 'subject', 'assessment', 'assessmentVersion', 'tenant'],
    });

    if (!row) {
      return ctx.notFound('Session not found');
    }

    return { data: row, meta: { tenantId } };
  },

  async create(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.createSession(ctx);
    return { data: row, meta: { tenantId } };
  },

  async update(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.updateSession(ctx);
    return { data: row, meta: { tenantId } };
  },

  async clone(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.cloneSession(ctx);
    return { data: row, meta: { tenantId } };
  },

  async listExamForms(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.listExamForms(ctx);
    return { data: row, meta: { tenantId } };
  },

  async checkExamForms(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.checkExamForms(ctx);
    return { data: row, meta: { tenantId } };
  },

  async finalizeExamForms(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.finalizeExamForms(ctx);
    return { data: row, meta: { tenantId } };
  },

  async previewApplyExamForms(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.previewApplyExamForms(ctx);
    return { data: row, meta: { tenantId } };
  },

  async confirmApplyExamForms(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.confirmApplyExamForms(ctx);
    return { data: row, meta: { tenantId } };
  },

  async listCandidates(ctx) {
    return listSessionCandidates(ctx);
  },

  async downloadCandidateTemplate(ctx) {
    return downloadSessionCandidateTemplate(ctx);
  },

  async previewCandidateImport(ctx) {
    return previewSessionCandidateImport(ctx);
  },

  async confirmCandidateImport(ctx) {
    return confirmSessionCandidateImport(ctx);
  },

  async addCandidateManual(ctx) {
    return addSessionCandidateManual(ctx);
  },

  async lookupCandidateLearner(ctx) {
    return lookupLearnerForSessionCandidate(ctx);
  },

  async removeCandidate(ctx) {
    return removeSessionCandidate(ctx);
  },

  async markReady(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const service = strapi.service(ASSESSMENT_SESSION_UID) as any;
    const row = await service.markReady(ctx);
    return { data: row, meta: { tenantId } };
  },

  async checkExamDistribution(ctx) {
    try {
      return { data: await inspectExamDistribution(ctx) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot check exam distribution');
    }
  },

  async distributeExamForms(ctx) {
    try {
      return { data: await distributeExams(ctx) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot distribute exams');
    }
  },

  async verifyExamDistribution(ctx) {
    try {
      return { data: await verifyExamDistribution(ctx) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot verify exam distribution');
    }
  },

  async checkSessionFinalization(ctx) {
    try {
      return { data: await inspectSessionFinalization(ctx) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot check session finalization');
    }
  },

  async finalizePreparedSession(ctx) {
    try {
      return { data: await finalizePreparedSession(ctx) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot finalize session');
    }
  },

  async listLearnerSessions(ctx) {
    try {
      return await listLearnerExamSessions(ctx);
    } catch (error: any) {
      ctx.status = Number(error?.status || 500);
      ctx.body = { success: false, error: { message: error?.message || 'Cannot list learner exam sessions' } };
    }
  },

  async getLearnerSession(ctx) {
    try {
      return await getLearnerExamSession(ctx);
    } catch (error: any) {
      ctx.status = Number(error?.status || 500);
      ctx.body = { success: false, error: { message: error?.message || 'Cannot load learner exam session' } };
    }
  },

  async enterLearnerSession(ctx) {
    try {
      return await enterLearnerExamSession(ctx);
    } catch (error: any) {
      ctx.status = Number(error?.status || 500);
      ctx.body = { success: false, error: { message: error?.message || 'Cannot enter exam session' } };
    }
  },

  async monitoring(ctx) {
    try {
      return { data: await inspectSessionMonitoring(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot inspect exam monitoring');
    }
  },

  async grantRetry(ctx) {
    try {
      return { data: await grantExamRetry(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot grant exam retry');
    }
  },

  async openExamPrecheck(ctx) {
    try {
      return { data: await inspectOpenExam(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot check open exam');
    }
  },

  async openExam(ctx) {
    try {
      return { data: await openExamSession(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot open exam');
    }
  },

  async closeExam(ctx) {
    try {
      return { data: await closeExamSession(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot close exam');
    }
  },

  async results(ctx) {
    try {
      return { data: await inspectSessionResults(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot inspect session results');
    }
  },

  async publishResults(ctx) {
    try {
      return { data: await publishSessionResults(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot publish session results');
    }
  },

  async checkResultProcessing(ctx) {
    try {
      return { data: await inspectSessionResultProcessing(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot inspect result processing');
    }
  },

  async regradePendingResults(ctx) {
    try {
      return { data: await regradeSessionPendingResults(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot regrade pending results');
    }
  },

  async attemptReview(ctx) {
    try {
      return { data: await inspectSessionAttemptReview(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot inspect attempt review');
    }
  },

  async previewResultRescore(ctx) {
    try {
      return { data: await previewSessionResultRescore(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot preview result rescore');
    }
  },

  async executeResultRescore(ctx) {
    try {
      return { data: await executeSessionResultRescore(ctx) };
    } catch (error: any) {
      return respondServiceError(ctx, error, 'Cannot execute result rescore');
    }
  },
}));
