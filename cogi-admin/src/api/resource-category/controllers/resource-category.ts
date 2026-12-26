import { resolveCurrentTenantId } from '../../../utils/tenant-scope';
import {
  createResourceCategory,
  deleteResourceCategory,
  getResourceCategoryTree,
  listResourceCategories,
  reorderResourceCategories,
  ResourceCategoryError,
  updateResourceCategory,
} from '../services/resource-category';

function handleError(ctx: any, error: any) {
  const status = Number(error?.status || (error instanceof ResourceCategoryError ? error.status : 500));
  const message = toText(error?.message) || 'Unexpected resource category error';
  if (status === 400) return ctx.badRequest(message);
  if (status === 401) return ctx.unauthorized(message);
  if (status === 403) return ctx.forbidden(message);
  if (status === 404) return ctx.notFound(message);
  if (status === 409) return ctx.conflict(message);
  strapi.log.error('[resource-category] unexpected error', error);
  return ctx.internalServerError(message);
}

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

export default {
  async list(ctx: any) {
    try {
      ctx.body = await listResourceCategories(ctx.query || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async listTree(ctx: any) {
    try {
      ctx.body = await getResourceCategoryTree(ctx.query || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async create(ctx: any) {
    try {
      ctx.body = await createResourceCategory(ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async update(ctx: any) {
    try {
      ctx.body = await updateResourceCategory(ctx.params?.id, ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async remove(ctx: any) {
    try {
      ctx.body = await deleteResourceCategory(ctx.params?.id, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async reorder(ctx: any) {
    try {
      ctx.body = await reorderResourceCategories(ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async listPublic(ctx: any) {
    try {
      const tenantId = resolveCurrentTenantId(ctx);
      ctx.body = await getResourceCategoryTree({ ...(ctx.query || {}), isActive: true }, tenantId);
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },
};

