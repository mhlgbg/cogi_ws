import { resolveCurrentTenantId, toText } from '../../../utils/tenant-scope';
import {
  createResource,
  deleteResource,
  draftResource,
  getPublicResourceBySlug,
  getResourceById,
  listPublicResources,
  listResources,
  publishResource,
  ResourceError,
  updateResource,
} from '../services/resource';

function handleError(ctx: any, error: any) {
  const status = Number(error?.status || (error instanceof ResourceError ? error.status : 500));
  const message = toText(error?.message) || 'Unexpected resource error';
  if (status === 400) return ctx.badRequest(message);
  if (status === 401) return ctx.unauthorized(message);
  if (status === 403) return ctx.forbidden(message);
  if (status === 404) return ctx.notFound(message);
  if (status === 409) return ctx.conflict(message);
  strapi.log.error('[resource] unexpected error', error);
  return ctx.internalServerError(message);
}

export default {
  async list(ctx: any) {
    try {
      ctx.body = await listResources(ctx.query || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async detail(ctx: any) {
    try {
      ctx.body = await getResourceById(ctx.params?.id, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async create(ctx: any) {
    try {
      ctx.body = await createResource(
        ctx.request?.body || {},
        resolveCurrentTenantId(ctx),
        toText(ctx.query?.status).toLowerCase() === 'published',
      );
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async update(ctx: any) {
    try {
      ctx.body = await updateResource(
        ctx.params?.id,
        ctx.request?.body || {},
        resolveCurrentTenantId(ctx),
        ctx.query?.status,
      );
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async remove(ctx: any) {
    try {
      ctx.body = await deleteResource(ctx.params?.id, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async publish(ctx: any) {
    try {
      ctx.body = await publishResource(ctx.params?.id, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async draft(ctx: any) {
    try {
      ctx.body = await draftResource(ctx.params?.id, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async listPublic(ctx: any) {
    try {
      ctx.body = await listPublicResources(ctx.query || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async detailPublic(ctx: any) {
    try {
      ctx.body = await getPublicResourceBySlug(ctx.params?.slug, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },
};

