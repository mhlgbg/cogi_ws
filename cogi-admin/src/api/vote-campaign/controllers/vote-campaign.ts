import {
  listVoteCampaigns,
  listMyVoteCampaigns,
  createVoteCampaign,
  getVoteCampaignDetail,
  getVoteCampaignPreview,
  updateVoteCampaign,
  openVoteCampaign,
  closeVoteCampaign,
  addVoteOption,
  addVoteCategory,
  updateVoteOption,
  updateVoteCategory,
  deleteVoteOption,
  deleteVoteCategory,
  addVoteParticipant,
  removeVoteParticipant,
  getVoteSubmitContext,
  getVoteOwnDraft,
  saveVoteOwnDraft,
  listVoteTenantUsers,
  addVoteManager,
  removeVoteManager,
  listVoteBallots,
  invalidateVoteBallot,
  createVoteRetryGrant,
  revokeVoteRetryGrant,
  getVoteResults,
  getVoteParticipantView,
  listVoteAuditLogs,
  exportVoteCampaign,
  submitVote,
} from '../services/vote-campaign';
import { VoteFoundationError } from '../../../services/vote-foundation';

async function requireUser(ctx: any) {
  let user = ctx.state?.user;
  if (!user?.id) {
    const header = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token) {
      try {
        const decoded = await strapi.plugin('users-permissions').service('jwt').verify(token);
        user = await strapi.db.query('plugin::users-permissions.user').findOne({
          where: { id: Number(decoded?.id) },
          select: ['id', 'username', 'email', 'blocked'],
        });
      } catch {}
    }
  }
  if (!user?.id) {
    ctx.unauthorized('Unauthorized');
    return null;
  }
  if (user.blocked) {
    ctx.unauthorized('Account is blocked');
    return null;
  }
  ctx.state.user = user;
  return user;
}

function handleError(ctx: any, error: any) {
  const status = Number(error?.status || (error instanceof VoteFoundationError ? error.status : 500));
  const message = error?.message || 'Vote campaign error';
  if (status === 400) return ctx.badRequest(message);
  if (status === 401) return ctx.unauthorized(message);
  if (status === 403) return ctx.forbidden(message);
  if (status === 404) return ctx.notFound(message);
  if (status === 409) return ctx.conflict(message);
  strapi.log.error('[vote-campaign] unexpected error', error);
  return ctx.internalServerError(message);
}

export default {
  async myCampaigns(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await listMyVoteCampaigns(ctx, Number(user.id)) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async participantView(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await getVoteParticipantView(ctx, Number(user.id), ctx.params?.id) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async list(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await listVoteCampaigns(ctx, Number(user.id)) };
    } catch (error) { return handleError(ctx, error); }
  },
  async create(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await createVoteCampaign(ctx, Number(user.id), ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async detail(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await getVoteCampaignDetail(ctx, Number(user.id), ctx.params?.id) };
    } catch (error) { return handleError(ctx, error); }
  },
  async preview(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await getVoteCampaignPreview(ctx, Number(user.id), ctx.params?.id) };
    } catch (error) { return handleError(ctx, error); }
  },
  async update(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await updateVoteCampaign(ctx, Number(user.id), ctx.params?.id, ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async open(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await openVoteCampaign(ctx, Number(user.id), ctx.params?.id) };
    } catch (error) { return handleError(ctx, error); }
  },
  async close(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await closeVoteCampaign(ctx, Number(user.id), ctx.params?.id) };
    } catch (error) { return handleError(ctx, error); }
  },
  async addOption(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await addVoteOption(ctx, Number(user.id), ctx.params?.id, ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async addCategory(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await addVoteCategory(ctx, Number(user.id), ctx.params?.id, ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async updateCategory(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await updateVoteCategory(ctx, Number(user.id), ctx.params?.campaignId, ctx.params?.categoryId, ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async deleteCategory(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await deleteVoteCategory(ctx, Number(user.id), ctx.params?.campaignId, ctx.params?.categoryId) };
    } catch (error) { return handleError(ctx, error); }
  },
  async updateOption(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await updateVoteOption(ctx, Number(user.id), ctx.params?.campaignId, ctx.params?.optionId, ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async deleteOption(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await deleteVoteOption(ctx, Number(user.id), ctx.params?.campaignId, ctx.params?.optionId) };
    } catch (error) { return handleError(ctx, error); }
  },
  async addParticipant(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await addVoteParticipant(ctx, Number(user.id), ctx.params?.id, ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async removeParticipant(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await removeVoteParticipant(ctx, Number(user.id), ctx.params?.id, ctx.params?.participantId) };
    } catch (error) { return handleError(ctx, error); }
  },
  async submitContext(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await getVoteSubmitContext(ctx, Number(user.id), ctx.params?.id) };
    } catch (error) { return handleError(ctx, error); }
  },
  async submit(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await submitVote(ctx, Number(user.id), ctx.params?.id, ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async ownDraft(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await getVoteOwnDraft(ctx, Number(user.id), ctx.params?.id) };
    } catch (error) { return handleError(ctx, error); }
  },
  async saveDraft(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      ctx.body = { success: true, data: await saveVoteOwnDraft(ctx, Number(user.id), ctx.params?.id, ctx.request?.body) };
    } catch (error) { return handleError(ctx, error); }
  },
  async tenantUsers(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await listVoteTenantUsers(ctx, Number(user.id), ctx.params?.id) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async addManager(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await addVoteManager(ctx, Number(user.id), ctx.params?.id, ctx.request?.body) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async removeManager(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await removeVoteManager(ctx, Number(user.id), ctx.params?.id, ctx.params?.managerUserId) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async ballots(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await listVoteBallots(ctx, Number(user.id), ctx.params?.id) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async invalidate(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await invalidateVoteBallot(ctx, Number(user.id), ctx.params?.campaignId, ctx.params?.ballotId, ctx.request?.body) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async grantRetry(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await createVoteRetryGrant(ctx, Number(user.id), ctx.params?.id, ctx.request?.body) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async revokeRetry(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await revokeVoteRetryGrant(ctx, Number(user.id), ctx.params?.id, ctx.params?.grantId, ctx.request?.body) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async results(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await getVoteResults(ctx, Number(user.id), ctx.params?.id) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async auditLogs(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try { ctx.body = { success: true, data: await listVoteAuditLogs(ctx, Number(user.id), ctx.params?.id) }; }
    catch (error) { return handleError(ctx, error); }
  },
  async export(ctx: any) {
    const user = await requireUser(ctx);
    if (!user) return;
    try {
      const file = await exportVoteCampaign(ctx, Number(user.id), ctx.params?.id);
      ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      ctx.set('Content-Disposition', `attachment; filename="${file.fileName}"`);
      ctx.body = file.buffer;
    } catch (error) { return handleError(ctx, error); }
  },
};
