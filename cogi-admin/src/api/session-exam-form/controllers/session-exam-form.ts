import { factories } from '@strapi/strapi';
import { mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';

const SESSION_EXAM_FORM_UID = 'api::session-exam-form.session-exam-form';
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

export default factories.createCoreController(SESSION_EXAM_FORM_UID as any, () => ({
  async find(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) return ctx.unauthorized('Unauthorized');
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) return ctx.forbidden('You do not have access to this tenant');

    const query = ctx.request?.query || ctx.query || {};
    const sessionRef = query.session || query.sessionId || query.assessmentSession || query.assessment_session;
    const where: Record<string, any> = {};

    if (sessionRef) {
      const sessionWhere = whereByParam(sessionRef);
      if (sessionWhere) where.assessmentSession = sessionWhere;
    }

    const rows = await strapi.db.query(SESSION_EXAM_FORM_UID).findMany({
      where: mergeTenantWhere(where, tenantId),
      populate: ['assessmentSession', 'assessment', 'assessmentVersion'],
      orderBy: [{ createdAt: 'desc' }],
    });

    return { data: rows || [], meta: { tenantId } };
  },

  async create(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) return ctx.unauthorized('Unauthorized');
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) return ctx.forbidden('You do not have access to this tenant');

    const payload = unwrapRequestData(ctx.request?.body ?? ctx.body ?? {});
    const service = strapi.service(SESSION_EXAM_FORM_UID) as any;
    const row = await service.createSessionExamForm(ctx, payload);
    return { data: row, meta: { tenantId } };
  },

  async delete(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) return ctx.unauthorized('Unauthorized');
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) return ctx.forbidden('You do not have access to this tenant');

    const service = strapi.service(SESSION_EXAM_FORM_UID) as any;
    const row = await service.deleteSessionExamForm(ctx, tenantId);
    return { data: row, meta: { tenantId } };
  },
}));
