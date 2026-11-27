import { factories } from '@strapi/strapi';
import { mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';

const USER_TENANT_UID = 'api::user-tenant.user-tenant';
const EXAM_SLOT_UID = 'api::exam-slot.exam-slot';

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
    return strapi.db.query('plugin::users-permissions.user').findOne({ where: { id: decoded.id }, select: ['id', 'email', 'blocked'] });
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

export default factories.createCoreController(EXAM_SLOT_UID as any, () => ({
  async find(ctx) {
    const tenantId = resolveCurrentTenantId(ctx);
    const authUser = await resolveAuthUser(ctx);
    if (!authUser?.id || authUser.blocked) {
      return ctx.unauthorized('Unauthorized');
    }
    if (!(await userHasTenantAccess(Number(authUser.id), tenantId))) {
      return ctx.forbidden('You do not have access to this tenant');
    }

    const campaignId = Number(ctx.query?.campaignId || 0);
    const where = mergeTenantWhere({ ...(campaignId ? { campaign: { id: { $eq: campaignId } } } : {}) }, tenantId);
    const rows = await strapi.db.query(EXAM_SLOT_UID).findMany({
      where,
      populate: ['campaign'],
      orderBy: [{ startAt: 'asc' }, { createdAt: 'desc' }],
    });
    return { data: rows || [], meta: { pagination: { page: 1, pageSize: rows.length } } };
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
    const startAt = data?.startAt;
    const endAt = data?.endAt;
    if (!startAt || !endAt) {
      return ctx.badRequest('startAt and endAt are required');
    }
    if (new Date(endAt).getTime() <= new Date(startAt).getTime()) {
      return ctx.badRequest('endAt must be after startAt');
    }

    const created = await strapi.db.query(EXAM_SLOT_UID).create({
      data: { ...data, tenant: tenantId },
    });
    return { data: created };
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

    const existing = await strapi.db.query(EXAM_SLOT_UID).findOne({
      where: mergeTenantWhere(whereByParam(ctx.params?.id), tenantId),
    });
    if (!existing) {
      return ctx.notFound('Slot not found');
    }

    const data = resolveRequestData(ctx);
    const updated = await strapi.db.query(EXAM_SLOT_UID).update({
      where: { id: existing.id },
      data: { ...data, tenant: tenantId },
    });
    return { data: updated };
  },
}));
