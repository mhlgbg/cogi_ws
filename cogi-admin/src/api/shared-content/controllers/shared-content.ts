import { resolveCurrentTenantId, toText } from '../../../utils/tenant-scope';
import {
  copySharedContent,
  createSharedContent,
  deleteSharedContent,
  detailSharedContent,
  draftSharedContent,
  listSharedContent,
  publicSharedContent,
  publishSharedContent,
  sharedContentReferences,
  SharedContentError,
  updateSharedContent,
} from '../services/shared-content';

function handle(ctx: any, error: any) {
  const status = Number(error?.status || (error instanceof SharedContentError ? error.status : 500));
  const message = toText(error?.message) || 'Unexpected shared content error';
  if (status === 400) return ctx.badRequest(message);
  if (status === 404) return ctx.notFound(message);
  if (status === 409) return ctx.conflict(message);
  strapi.log.error('[shared-content] unexpected error', error);
  return ctx.internalServerError(message);
}

export default {
  async list(ctx: any) { try { ctx.body = await listSharedContent(ctx.query || {}, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async create(ctx: any) { try { ctx.body = await createSharedContent(ctx.request?.body || {}, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async detail(ctx: any) { try { ctx.body = await detailSharedContent(ctx.params?.id, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async update(ctx: any) { try { ctx.body = await updateSharedContent(ctx.params?.id, ctx.request?.body || {}, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async remove(ctx: any) { try { ctx.body = await deleteSharedContent(ctx.params?.id, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async publish(ctx: any) { try { ctx.body = await publishSharedContent(ctx.params?.id, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async draft(ctx: any) { try { ctx.body = await draftSharedContent(ctx.params?.id, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async copy(ctx: any) { try { ctx.body = await copySharedContent(ctx.params?.id, ctx.request?.body || {}, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async references(ctx: any) { try { ctx.body = await sharedContentReferences(ctx.params?.id, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
  async publicByCode(ctx: any) { try { ctx.body = await publicSharedContent(ctx.params?.type, ctx.params?.code, resolveCurrentTenantId(ctx)); } catch (error: any) { return handle(ctx, error); } },
};
