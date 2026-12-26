import { resolveCurrentTenantId, toText } from '../../../utils/tenant-scope';
import {
  executeResourceImport,
  previewListImport,
  previewUrlImport,
  ResourceImportError,
} from '../services/resource-import';

function handleError(ctx: any, error: any) {
  const status = Number(error?.status || (error instanceof ResourceImportError ? error.status : 500));
  const message = toText(error?.message) || 'Unexpected resource import error';
  if (status === 400) return ctx.badRequest(message);
  if (status === 401) return ctx.unauthorized(message);
  if (status === 403) return ctx.forbidden(message);
  if (status === 404) return ctx.notFound(message);
  if (status === 409) return ctx.conflict(message);
  if (status === 413) {
    ctx.status = 413;
    ctx.body = { data: null, error: { status, message } };
    return;
  }
  strapi.log.error('[resource-import] unexpected error', error);
  return ctx.internalServerError(message);
}

export default {
  async previewUrl(ctx: any) {
    try {
      ctx.body = await previewUrlImport(ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async previewList(ctx: any) {
    try {
      ctx.body = await previewListImport(ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async execute(ctx: any) {
    try {
      const tenantId = resolveCurrentTenantId(ctx);
      const userId = Number(ctx.state?.user?.id || 0) || null;
      ctx.body = await executeResourceImport(ctx.request?.body || {}, tenantId, userId);
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },
};

