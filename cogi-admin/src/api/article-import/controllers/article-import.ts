import { previewArticleImport } from '../services/article-import';
import { resolveCurrentTenantId } from '../../../utils/tenant-scope';

function authHeader(ctx: any): boolean {
  const stateUser = ctx.state?.user;
  if (stateUser?.id) return true;
  const auth = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
  return typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ');
}

export default {
  async preview(ctx: any) {
    if (!authHeader(ctx)) {
      return ctx.unauthorized('Unauthorized');
    }

    try {
      const tenantId = resolveCurrentTenantId(ctx);
      const url = ctx.request?.body?.url;
      const data = await previewArticleImport({
        tenantId,
        url,
        userId: ctx.state?.user?.id || null,
        requestOrigin: ctx.request?.origin || '',
      });
      ctx.body = { success: true, data };
    } catch (error: any) {
      const status = Number(error?.status || 400);
      const message = String(error?.message || 'Không thể nhập Article');
      if (process.env.NODE_ENV !== 'production') {
        const stack = typeof error?.stack === 'string' ? error.stack : '';
        strapi.log.error(
          `[article-import] preview failed status=${status} message="${message}" url="${String(ctx.request?.body?.url || '')}"${stack ? `\n${stack}` : ''}`,
        );
      }
      if (status === 404) return ctx.notFound(message);
      if (status === 409) return ctx.conflict(message);
      return ctx.badRequest(message);
    }
  },
};
