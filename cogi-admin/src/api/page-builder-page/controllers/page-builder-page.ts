import { resolveCurrentTenantId, toText } from '../../../utils/tenant-scope';
import {
  copyPageBuilderPage,
  createPageBuilderTemplate,
  createPageBuilderPage,
  deletePageBuilderPage,
  draftPageBuilderPage,
  getAuthenticatedUserIdFromContext,
  getPageBuilderPageDetail,
  getPublicPageBuilderHome,
  getPublicPageBuilderPageBySlug,
  listPageBuilderPages,
  listPageBuilderTemplates,
  PageBuilderPageError,
  publishPageBuilderPage,
  templatePageBuilderPage,
  updatePageBuilderPage,
} from '../services/page-builder-page';

function handleError(ctx: any, error: any) {
  const status = Number(error?.status || (error instanceof PageBuilderPageError ? error.status : 500));
  const message = toText(error?.message) || 'Unexpected page builder page error';
  if (status === 400) return ctx.badRequest(message);
  if (status === 401) return ctx.unauthorized(message);
  if (status === 403) return ctx.forbidden(message);
  if (status === 404) return ctx.notFound(message);
  if (status === 409) return ctx.conflict(message);
  strapi.log.error('[page-builder-page] unexpected error', error);
  return ctx.internalServerError(message);
}

export default {
  async listTemplates(ctx: any) {
    try {
      ctx.body = await listPageBuilderTemplates(resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async createTemplate(ctx: any) {
    try {
      ctx.body = await createPageBuilderTemplate(ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },
  async list(ctx: any) {
    try {
      ctx.body = await listPageBuilderPages(ctx.query || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async detail(ctx: any) {
    try {
      ctx.body = await getPageBuilderPageDetail(ctx.params?.id, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async create(ctx: any) {
    try {
      ctx.body = await createPageBuilderPage(ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async update(ctx: any) {
    try {
      ctx.body = await updatePageBuilderPage(ctx.params?.id, ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async remove(ctx: any) {
    try {
      const userId = await getAuthenticatedUserIdFromContext(ctx);
      ctx.body = await deletePageBuilderPage(
        ctx.params?.id,
        resolveCurrentTenantId(ctx),
        userId,
        toText(ctx.request?.body?.reason),
      );
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async publish(ctx: any) {
    try {
      ctx.body = await publishPageBuilderPage(ctx.params?.id, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async draft(ctx: any) {
    try {
      ctx.body = await draftPageBuilderPage(ctx.params?.id, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async copy(ctx: any) {
    try {
      ctx.body = await copyPageBuilderPage(ctx.params?.id, ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async markTemplate(ctx: any) {
    try {
      ctx.body = await templatePageBuilderPage(ctx.params?.id, ctx.request?.body || {}, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async publicBySlug(ctx: any) {
    try {
      ctx.body = await getPublicPageBuilderPageBySlug(ctx.params?.slug, resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },

  async publicHome(ctx: any) {
    try {
      ctx.body = await getPublicPageBuilderHome(resolveCurrentTenantId(ctx));
    } catch (error: any) {
      return handleError(ctx, error);
    }
  },
};
