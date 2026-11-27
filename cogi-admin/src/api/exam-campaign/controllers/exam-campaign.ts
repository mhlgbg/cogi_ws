import { factories } from '@strapi/strapi';
import { mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';
import { distributeExams, inspectExamDistribution, verifyExamDistribution } from '../../assessment-session/services/exam-distribution';
import { finalizePreparedSession, inspectSessionFinalization } from '../../assessment-session/services/exam-distribution';
import { closeExam as closeCampaignExam, inspectOpenExam, openExam as openCampaignExam } from '../../assessment-session/services/exam-distribution';

const USER_TENANT_UID = 'api::user-tenant.user-tenant';
const EXAM_CAMPAIGN_UID = 'api::exam-campaign.exam-campaign';

function resolveRequestData(ctx: any): Record<string, any> {
  const body = ctx.request?.body ?? {};
  if (body && typeof body === 'object' && 'data' in body && body.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
    return { ...body.data };
  }
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    return { ...body };
  }
  return {};
}

function normalizeDateValue(value: any) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  return text.slice(0, 10);
}

function normalizeCampaignPayload(data: any) {
  const payload = { ...(data || {}) };

  if (payload.startDate === undefined && payload.startAt !== undefined) {
    payload.startDate = normalizeDateValue(payload.startAt);
  }
  if (payload.endDate === undefined && payload.endAt !== undefined) {
    payload.endDate = normalizeDateValue(payload.endAt);
  }

  if (payload.startDate !== undefined && payload.startDate !== null && payload.startDate !== '') {
    payload.startDate = normalizeDateValue(payload.startDate);
  }
  if (payload.endDate !== undefined && payload.endDate !== null && payload.endDate !== '') {
    payload.endDate = normalizeDateValue(payload.endDate);
  }

  if (payload.startDate === '') payload.startDate = null;
  if (payload.endDate === '') payload.endDate = null;

  if (payload.startDate && payload.endDate && payload.startDate > payload.endDate) {
    throw new Error('startDate cannot be after endDate');
  }

  delete payload.startAt;
  delete payload.endAt;
  return payload;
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

export default factories.createCoreController(EXAM_CAMPAIGN_UID as any, () => ({
  async find(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      return ctx.unauthorized('Unauthorized');
    }

    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      return ctx.forbidden('You do not have access to this tenant');
    }

    const search = String(ctx.query?.search || '').trim();
    const where = mergeTenantWhere({
      ...(search ? {
        $or: [
          { code: { $containsi: search } },
          { name: { $containsi: search } },
        ],
      } : {}),
    }, tenantId);

    const rows = await strapi.db.query(EXAM_CAMPAIGN_UID).findMany({
      where,
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    });

    return { data: rows || [], meta: { pagination: { page: 1, pageSize: rows.length } } };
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

    const row = await strapi.db.query(EXAM_CAMPAIGN_UID).findOne({
      where: mergeTenantWhere(whereByParam(ctx.params?.id), tenantId),
    });

    if (!row) {
      return ctx.notFound('Campaign not found');
    }

    return { data: row };
  },

  async create(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      return ctx.unauthorized('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      return ctx.forbidden('You do not have access to this tenant');
    }

    const data = resolveRequestData(ctx);
    if (!data || typeof data !== 'object' || Object.keys(data).length === 0) {
      return ctx.badRequest('Payload is required');
    }

    try {
      const normalized = normalizeCampaignPayload(data);
      const created = await strapi.db.query(EXAM_CAMPAIGN_UID).create({
        data: { ...normalized, tenant: tenantId },
      });
      return { data: created };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Invalid campaign payload');
    }
  },

  async update(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      return ctx.unauthorized('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      return ctx.forbidden('You do not have access to this tenant');
    }

    const existing = await strapi.db.query(EXAM_CAMPAIGN_UID).findOne({
      where: mergeTenantWhere(whereByParam(ctx.params?.id), tenantId),
    });
    if (!existing) {
      return ctx.notFound('Campaign not found');
    }

    const data = resolveRequestData(ctx);
    try {
      const normalized = normalizeCampaignPayload(data);
      const updated = await strapi.db.query(EXAM_CAMPAIGN_UID).update({
        where: { id: existing.id },
        data: { ...normalized, tenant: tenantId },
      });
      return { data: updated };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Invalid campaign payload');
    }
  },

  async checkExamDistribution(ctx) {
    try {
      return { data: await inspectExamDistribution(ctx, ctx.params?.id) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot check exam distribution');
    }
  },

  async distributeExams(ctx) {
    try {
      return { data: await distributeExams(ctx, ctx.params?.id) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot distribute exams');
    }
  },

  async verifyExamDistribution(ctx) {
    try {
      return { data: await verifyExamDistribution(ctx, ctx.params?.id) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot verify exam distribution');
    }
  },

  async checkSessionFinalization(ctx) {
    try {
      return { data: await inspectSessionFinalization(ctx, ctx.params?.id) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot check session finalization');
    }
  },

  async finalizePreparedSessions(ctx) {
    try {
      return { data: await finalizePreparedSession(ctx, ctx.params?.id) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot finalize sessions');
    }
  },

  async openExamPrecheck(ctx) {
    try {
      return { data: await inspectOpenExam(ctx, ctx.params?.id) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot check open exam');
    }
  },

  async openExams(ctx) {
    try {
      return { data: await openCampaignExam(ctx, ctx.params?.id) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot open exams');
    }
  },

  async closeExams(ctx) {
    try {
      return { data: await closeCampaignExam(ctx, ctx.params?.id) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Cannot close exams');
    }
  },
}));
