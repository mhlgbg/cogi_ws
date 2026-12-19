import { resolveCurrentTenantId } from '../../../utils/tenant-scope';
import XLSX from 'xlsx';
import {
  VoteFoundationError,
  assertManagerAccess,
  assertParticipantEligibility,
  closeCampaign,
  grantRetry,
  invalidateBallot,
  revokeCoManager,
  revokeRetryGrant,
  submitBallot,
} from '../../../services/vote-foundation';

class VoteCampaignError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function positiveInt(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new VoteCampaignError(400, `${field} is required`);
  }
  return parsed;
}

function payload(body: any): Record<string, unknown> {
  if (body?.data && typeof body.data === 'object' && !Array.isArray(body.data)) return body.data;
  return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
}

function normalizeRankScoreConfig(raw: unknown, rankCount: number): Record<number, number> {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new VoteCampaignError(400, 'Cấu hình điểm xếp hạng phải là JSON hợp lệ');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new VoteCampaignError(400, 'Cấu hình điểm xếp hạng không hợp lệ');
  }
  const result: Record<number, number> = {};
  for (let rank = 1; rank <= rankCount; rank += 1) {
    const score = (parsed as any)[rank] ?? (parsed as any)[String(rank)];
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) {
      throw new VoteCampaignError(400, `Điểm cho hạng ${rank} không hợp lệ`);
    }
    result[rank] = score;
  }
  return result;
}

function iso(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new VoteCampaignError(400, 'Thời gian không hợp lệ');
  return date.toISOString();
}

function normalizeCampaign(row: any) {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description || '',
    voteType: row.vote_type,
    minSelections: row.min_selections,
    maxSelections: row.max_selections,
    rankCount: row.rank_count,
    rankScoreConfig: row.rank_score_config || null,
    campaignStatus: row.campaign_status,
    openMode: row.open_mode,
    participantScopeMode: row.participant_scope_mode,
    resultPublished: Boolean(row.result_published),
    identityDetailPublished: Boolean(row.identity_detail_published),
    startAt: row.start_at,
    endAt: row.end_at,
    coreConfigLockedAt: row.core_config_locked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isCampaignOpen(campaign: any, now: Date): boolean {
  if (String(campaign?.campaign_status || '') !== 'OPEN') return false;
  const startAt = campaign?.start_at ? new Date(campaign.start_at).getTime() : null;
  const endAt = campaign?.end_at ? new Date(campaign.end_at).getTime() : null;
  if (startAt !== null && !Number.isNaN(startAt) && now.getTime() < startAt) return false;
  if (endAt !== null && !Number.isNaN(endAt) && now.getTime() > endAt) return false;
  return true;
}

function tenantId(ctx: any): number {
  return positiveInt(resolveCurrentTenantId(ctx), 'tenant');
}

async function ensureCampaignManager(trx: any, tenantIdValue: number, campaignId: number, userId: number, requireCreator = false) {
  await assertManagerAccess({
    tenantId: tenantIdValue,
    campaignId,
    userId,
    requireCreator,
    trx,
  });
}

async function validateVoteImageAsset(tenantIdValue: number, value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  const assetId = positiveInt(value, 'imageAssetId');
  const asset = await strapi.db.query('api::file-asset.file-asset').findOne({
    where: { id: assetId, tenant: tenantIdValue, status: 'ACTIVE', isDeleted: false },
    select: ['id', 'mimeType'],
  });
  if (!asset) throw new VoteCampaignError(400, 'Ảnh không thuộc tenant hoặc không còn active');
  if (!String(asset.mimeType || '').startsWith('image/')) throw new VoteCampaignError(400, 'File ảnh không hợp lệ');
  return assetId;
}

export function getVoteTenantId(ctx: any) {
  return tenantId(ctx);
}

export async function listMyVoteCampaigns(ctx: any, userId: number) {
  const tenantIdValue = tenantId(ctx);
  const membership = await strapi.db.connection('user_tenants as ut')
    .innerJoin('user_tenants_user_lnk as utu', 'utu.user_tenant_id', 'ut.id')
    .innerJoin('user_tenants_tenant_lnk as utt', 'utt.user_tenant_id', 'ut.id')
    .where({ 'utt.tenant_id': tenantIdValue, 'utu.user_id': userId, 'ut.user_tenant_status': 'active' })
    .first();
  if (!membership) throw new VoteCampaignError(403, 'Membership tenant không hợp lệ');
  const rows = await strapi.db.connection('vote_campaigns as vc')
    .leftJoin('vote_participants as vp', function join(this: any) {
      this.on('vp.campaign_id', 'vc.id')
        .andOnVal('vp.tenant_id', tenantIdValue)
        .andOnVal('vp.user_id', userId)
        .andOnVal('vp.participant_status', 'ACTIVE');
    })
    .where({ 'vc.tenant_id': tenantIdValue, 'vc.is_deleted': false })
    .andWhere((builder: any) => {
      builder.where('vc.participant_scope_mode', 'ALL_TENANT').orWhereNotNull('vp.id');
    })
    .select('vc.*')
    .orderBy('vc.created_at', 'desc');
  const clockResult = await strapi.db.connection.raw('select clock_timestamp() as now');
  const now = new Date(clockResult?.rows?.[0]?.now || new Date().toISOString());
  const campaignIds = rows.map((row: any) => Number(row.id));
  const validities = campaignIds.length
    ? await strapi.db.connection('vote_ballot_validities')
        .where({ tenant_id: tenantIdValue, voter_id: userId })
        .whereIn('campaign_id', campaignIds)
        .select(['campaign_id', 'valid_ballot_id', 'has_historical_ballot'])
    : [];
  const latestBallots = campaignIds.length
    ? await strapi.db.connection('vote_ballots')
        .where({ tenant_id: tenantIdValue, voter_id: userId })
        .whereIn('campaign_id', campaignIds)
        .orderBy('submitted_at', 'desc')
        .select(['id', 'campaign_id', 'invalidation_status', 'submitted_at'])
    : [];
  const grants = campaignIds.length
    ? await strapi.db.connection('vote_retry_grants')
        .where({ tenant_id: tenantIdValue, user_id: userId, grant_status: 'GRANTED' })
        .whereIn('campaign_id', campaignIds)
        .select(['id', 'campaign_id'])
    : [];

  return rows.map((row: any) => {
    const campaignId = Number(row.id);
    const validity = validities.find((item: any) => Number(item.campaign_id) === campaignId);
    const latestBallot = latestBallots.find((item: any) => Number(item.campaign_id) === campaignId);
    const retryGrant = grants.find((item: any) => Number(item.campaign_id) === campaignId);
    const hasValidBallot = Boolean(validity?.valid_ballot_id);
    const hasInvalidatedBallot = Boolean(validity?.has_historical_ballot && latestBallot && latestBallot.invalidation_status === 'INVALIDATED');
    const canAccept = isCampaignOpen(row, now);
    const canRetry = hasInvalidatedBallot && !hasValidBallot && Boolean(retryGrant) && canAccept;
    const canSubmit = !hasValidBallot && !validity?.has_historical_ballot && canAccept;
    const personalStatus = hasValidBallot
      ? 'VALID_BALLOT'
      : canRetry
        ? 'RETRY_AVAILABLE'
        : hasInvalidatedBallot
          ? 'INVALIDATED_NO_GRANT'
          : canAccept
            ? 'NOT_SUBMITTED'
            : 'CAMPAIGN_CLOSED';

    return {
      ...normalizeCampaign(row),
      personalStatus,
      canSubmit,
      canRetry,
      canViewBallot: Boolean(latestBallot),
      latestBallotId: latestBallot ? Number(latestBallot.id) : null,
      retryGrantId: retryGrant ? Number(retryGrant.id) : null,
      submittedAt: latestBallot?.submitted_at || null,
    };
  });
}

export async function listVoteCampaigns(ctx: any, userId: number) {
  const tenantIdValue = tenantId(ctx);
  const rows = await strapi.db.connection('vote_campaigns as vc')
    .innerJoin('vote_managers as vm', function join(this: any) {
      this.on('vm.campaign_id', 'vc.id')
        .andOnVal('vm.tenant_id', tenantIdValue)
        .andOnVal('vm.assignment_status', 'ACTIVE');
    })
    .where({ 'vc.tenant_id': tenantIdValue, 'vc.is_deleted': false, 'vm.user_id': userId })
    .select('vc.*')
    .orderBy('vc.created_at', 'desc');
  return rows.map(normalizeCampaign);
}

export async function createVoteCampaign(ctx: any, userId: number, body: any) {
  const tenantIdValue = tenantId(ctx);
  const data = payload(body);
  const imageAssetId = Object.prototype.hasOwnProperty.call(data, 'imageAssetId')
    ? await validateVoteImageAsset(tenantIdValue, data.imageAssetId)
    : undefined;
  const name = text(data.name);
  if (!name) throw new VoteCampaignError(400, 'Tên chiến dịch là bắt buộc');

  const voteType = text(data.voteType).toUpperCase();
  if (!['SINGLE', 'MULTIPLE', 'RANKED'].includes(voteType)) {
    throw new VoteCampaignError(400, 'Hình thức bình chọn không hợp lệ');
  }

  const participantScopeMode = text(data.participantScopeMode).toUpperCase();
  if (!['ALL_TENANT', 'ASSIGNED'].includes(participantScopeMode)) {
    throw new VoteCampaignError(400, 'Phạm vi người tham gia không hợp lệ');
  }

  const startAt = iso(data.startAt);
  const endAt = iso(data.endAt);
  if (startAt && endAt && new Date(endAt).getTime() < new Date(startAt).getTime()) {
    throw new VoteCampaignError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
  }

  const minSelections = data.minSelections === null || data.minSelections === undefined || data.minSelections === '' ? null : positiveInt(data.minSelections, 'minSelections');
  const maxSelections = data.maxSelections === null || data.maxSelections === undefined || data.maxSelections === '' ? null : positiveInt(data.maxSelections, 'maxSelections');
  const rankCount = data.rankCount === null || data.rankCount === undefined || data.rankCount === '' ? null : positiveInt(data.rankCount, 'rankCount');

  let rankScoreConfig: unknown = null;
  if (voteType === 'RANKED') {
    if (!rankCount) throw new VoteCampaignError(400, 'rankCount là bắt buộc với xếp hạng');
    const raw = data.rankScoreConfig;
    rankScoreConfig = normalizeRankScoreConfig(raw, rankCount);
  }

  return strapi.db.connection.transaction(async (trx: any) => {
    const [created] = await trx('vote_campaigns')
      .insert({
        tenant_id: tenantIdValue,
        name,
        description: text(data.description) || null,
        vote_type: voteType,
        min_selections: minSelections,
        max_selections: maxSelections,
        rank_count: rankCount,
        rank_score_config: rankScoreConfig ? JSON.stringify(rankScoreConfig) : null,
        campaign_status: 'DRAFT',
        open_mode: startAt ? 'SCHEDULED' : 'MANUAL',
        participant_scope_mode: participantScopeMode,
        result_published: Boolean(data.resultPublished),
        identity_detail_published: Boolean(data.identityDetailPublished),
        start_at: startAt,
        end_at: endAt,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .returning(['id']);

    const campaignId = Number(created?.id || 0);
    if (!campaignId) throw new VoteCampaignError(500, 'Không tạo được chiến dịch');

    await trx('vote_managers').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      user_id: userId,
      role: 'CREATOR',
      assignment_status: 'ACTIVE',
      assigned_by: userId,
      assigned_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      actor_user_id: userId,
      action_type: 'CAMPAIGN_CREATE',
      target_type: 'vote_campaign',
      target_id: String(campaignId),
      before_data: null,
      after_data: JSON.stringify(normalizeCampaign(await trx('vote_campaigns').where({ id: campaignId }).first())),
      occurred_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    return normalizeCampaign(await trx('vote_campaigns').where({ id: campaignId }).first());
  });
}

export async function getVoteCampaignDetail(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    const options = await trx('vote_options').where({ tenant_id: tenantIdValue, campaign_id: campaignId, is_deleted: false }).orderBy('display_order').orderBy('id');
    const participants = await trx('vote_participants').where({ tenant_id: tenantIdValue, campaign_id: campaignId, participant_status: 'ACTIVE' }).orderBy('id');
    const managers = await trx('vote_managers').where({ tenant_id: tenantIdValue, campaign_id: campaignId, assignment_status: 'ACTIVE' }).orderBy('id');
    const ballotCount = await trx('vote_ballots').where({ tenant_id: tenantIdValue, campaign_id: campaignId, invalidation_status: 'ACTIVE' }).count('* as count').first();

    return {
      campaign: normalizeCampaign(campaign),
      options: options.map((item: any) => ({
        id: Number(item.id),
        code: item.code,
        title: item.title,
        description: item.description,
        displayOrder: item.display_order,
        imageAssetId: item.image_asset_id,
        imageUrl: item.image_asset_id ? `/api/storage/files/${item.image_asset_id}/download` : null,
      })),
      participants: participants.map((item: any) => ({ id: Number(item.id), userId: Number(item.user_id), status: item.participant_status })),
      managers: managers.map((item: any) => ({ id: Number(item.id), userId: Number(item.user_id), role: item.role })),
      activeBallotCount: Number(ballotCount?.count || 0),
    };
  });
}

export async function getVoteCampaignPreview(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const campaign = await trx('vote_campaigns')
      .where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false })
      .first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    const options = await trx('vote_options')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, is_deleted: false })
      .orderBy('display_order')
      .orderBy('id');
    return {
      campaign: normalizeCampaign(campaign),
      options: options.map((item: any) => ({
        id: Number(item.id),
        title: item.title,
        description: item.description || '',
        displayOrder: item.display_order,
        imageAssetId: item.image_asset_id ? Number(item.image_asset_id) : null,
        imageUrl: item.image_asset_id ? `/api/storage/files/${item.image_asset_id}/download` : null,
      })),
    };
  });
}

export async function updateVoteCampaign(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const data = payload(body);
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');

    const startAt = iso(data.startAt);
    const endAt = iso(data.endAt);
    if (startAt && endAt && new Date(endAt).getTime() < new Date(startAt).getTime()) {
      throw new VoteCampaignError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
    }

    const updates: Record<string, unknown> = {
      name: text(data.name) || campaign.name,
      description: text(data.description) || null,
      start_at: startAt,
      end_at: endAt,
      participant_scope_mode: text(data.participantScopeMode).toUpperCase() || campaign.participant_scope_mode,
      result_published: Object.prototype.hasOwnProperty.call(data, 'resultPublished') ? Boolean(data.resultPublished) : campaign.result_published,
      identity_detail_published: Object.prototype.hasOwnProperty.call(data, 'identityDetailPublished') ? Boolean(data.identityDetailPublished) : campaign.identity_detail_published,
      updated_at: new Date().toISOString(),
    };

    if (!campaign.core_config_locked_at) {
      const voteType = text(data.voteType).toUpperCase();
      if (voteType) {
        if (!['SINGLE', 'MULTIPLE', 'RANKED'].includes(voteType)) throw new VoteCampaignError(400, 'Hình thức bình chọn không hợp lệ');
        updates.vote_type = voteType;
      }
      if (Object.prototype.hasOwnProperty.call(data, 'minSelections')) updates.min_selections = data.minSelections === '' || data.minSelections === null ? null : positiveInt(data.minSelections, 'minSelections');
      if (Object.prototype.hasOwnProperty.call(data, 'maxSelections')) updates.max_selections = data.maxSelections === '' || data.maxSelections === null ? null : positiveInt(data.maxSelections, 'maxSelections');
      if (Object.prototype.hasOwnProperty.call(data, 'rankCount')) updates.rank_count = data.rankCount === '' || data.rankCount === null ? null : positiveInt(data.rankCount, 'rankCount');
      if (Object.prototype.hasOwnProperty.call(data, 'rankScoreConfig')) {
        const nextVoteType = String(updates.vote_type || campaign.vote_type);
        const nextRankCount = Number(updates.rank_count ?? campaign.rank_count);
        updates.rank_score_config = nextVoteType === 'RANKED' && nextRankCount > 0
          ? JSON.stringify(normalizeRankScoreConfig(data.rankScoreConfig, nextRankCount))
          : null;
      }
    } else {
      const voteType = text(data.voteType).toUpperCase() || String(campaign.vote_type);
      const rankCount = data.rankCount === '' || data.rankCount === null || data.rankCount === undefined
        ? campaign.rank_count
        : positiveInt(data.rankCount, 'rankCount');
      const nextScore = data.rankScoreConfig === undefined || data.rankScoreConfig === null
        ? campaign.rank_score_config
        : data.rankScoreConfig;
      if (
        voteType !== String(campaign.vote_type)
        || (data.minSelections !== undefined && Number(data.minSelections || 0) !== Number(campaign.min_selections || 0))
        || (data.maxSelections !== undefined && Number(data.maxSelections || 0) !== Number(campaign.max_selections || 0))
        || rankCount !== Number(campaign.rank_count)
        || JSON.stringify(nextScore) !== JSON.stringify(campaign.rank_score_config)
      ) {
        throw new VoteCampaignError(409, 'Cấu hình cốt lõi đã bị khóa sau phiếu đầu tiên');
      }
    }

    await trx('vote_campaigns').where({ id: campaignId, tenant_id: tenantIdValue }).update(updates);
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      actor_user_id: userId,
      action_type: 'CAMPAIGN_UPDATE',
      target_type: 'vote_campaign',
      target_id: String(campaignId),
      before_data: JSON.stringify(campaign),
      after_data: JSON.stringify(updates),
      occurred_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    return normalizeCampaign(await trx('vote_campaigns').where({ id: campaignId }).first());
  });
}

export async function openVoteCampaign(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    await trx('vote_campaigns').where({ id: campaignId, tenant_id: tenantIdValue }).update({ campaign_status: 'OPEN', updated_at: new Date().toISOString() });
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue, campaign_id: campaignId, actor_user_id: userId,
      action_type: 'CAMPAIGN_OPEN', target_type: 'vote_campaign', target_id: String(campaignId),
      occurred_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return normalizeCampaign(await trx('vote_campaigns').where({ id: campaignId }).first());
  });
}

export async function closeVoteCampaign(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  await closeCampaign({ tenantId: tenantIdValue, campaignId, actorUserId: userId });
  return (await strapi.db.connection('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId }).first())?.campaign_status
    ? normalizeCampaign(await strapi.db.connection('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId }).first())
    : null;
}

export async function addVoteOption(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const data = payload(body);
  const title = text(data.title);
  if (!title) throw new VoteCampaignError(400, 'Tên đối tượng là bắt buộc');
  const imageAssetId = await validateVoteImageAsset(tenantIdValue, data.imageAssetId);
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const [row] = await trx('vote_options').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      code: text(data.code) || null,
      title,
      description: text(data.description) || null,
      display_order: Number.isInteger(Number(data.displayOrder)) ? Number(data.displayOrder) : 0,
      image_asset_id: imageAssetId,
      is_deleted: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).returning(['id']);
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue, campaign_id: campaignId, actor_user_id: userId,
      action_type: 'OPTION_ADD', target_type: 'vote_option', target_id: String(row.id),
      metadata: JSON.stringify({ title }),
      occurred_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return row;
  });
}

export async function updateVoteOption(ctx: any, userId: number, campaignIdValue: unknown, optionIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const optionId = positiveInt(optionIdValue, 'optionId');
  const data = payload(body);
  const imageAssetId = Object.prototype.hasOwnProperty.call(data, 'imageAssetId')
    ? await validateVoteImageAsset(tenantIdValue, data.imageAssetId)
    : undefined;
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const before = await trx('vote_options').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: optionId, is_deleted: false }).first();
    if (!before) throw new VoteCampaignError(404, 'Không tìm thấy đối tượng');
    await trx('vote_options').where({ id: optionId }).update({
      title: text(data.title) || before.title,
      description: text(data.description) || null,
      display_order: Number.isInteger(Number(data.displayOrder)) ? Number(data.displayOrder) : before.display_order,
      image_asset_id: imageAssetId === undefined ? before.image_asset_id : imageAssetId,
      updated_at: new Date().toISOString(),
    });
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue, campaign_id: campaignId, actor_user_id: userId,
      action_type: 'OPTION_UPDATE', target_type: 'vote_option', target_id: String(optionId),
      before_data: JSON.stringify(before), metadata: JSON.stringify(data),
      occurred_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return trx('vote_options').where({ id: optionId }).first();
  });
}

export async function deleteVoteOption(ctx: any, userId: number, campaignIdValue: unknown, optionIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const optionId = positiveInt(optionIdValue, 'optionId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const ballotRefs = await trx('vote_ballot_items').where({ tenant_id: tenantIdValue, campaign_id: campaignId, option_id: optionId }).count('* as count').first();
    await trx('vote_options').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: optionId }).update({
      is_deleted: true,
      deleted_at: new Date().toISOString(),
      deleted_by: userId,
      updated_at: new Date().toISOString(),
    });
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue, campaign_id: campaignId, actor_user_id: userId,
      action_type: 'OPTION_SOFT_DELETE', target_type: 'vote_option', target_id: String(optionId),
      metadata: JSON.stringify({ referencedBallotItems: Number(ballotRefs?.count || 0) }),
      occurred_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return { id: optionId, softDeleted: true };
  });
}

export async function addVoteParticipant(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const participantUserId = positiveInt(payload(body).userId, 'userId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const membership = await trx('user_tenants as ut')
      .innerJoin('user_tenants_user_lnk as utu', 'utu.user_tenant_id', 'ut.id')
      .innerJoin('user_tenants_tenant_lnk as utt', 'utt.user_tenant_id', 'ut.id')
      .where({ 'utt.tenant_id': tenantIdValue, 'utu.user_id': participantUserId, 'ut.user_tenant_status': 'active' })
      .first();
    if (!membership) throw new VoteCampaignError(400, 'Người dùng không có membership active trong tenant');
    const existing = await trx('vote_participants').where({ tenant_id: tenantIdValue, campaign_id: campaignId, user_id: participantUserId, participant_status: 'ACTIVE' }).first();
    if (existing) return existing;
    const [row] = await trx('vote_participants').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      user_id: participantUserId,
      participant_status: 'ACTIVE',
      added_by: userId,
      added_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).returning(['id']);
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue, campaign_id: campaignId, actor_user_id: userId,
      action_type: 'PARTICIPANT_ADD', target_type: 'vote_participant', target_id: String(row.id),
      metadata: JSON.stringify({ participantUserId }), occurred_at: new Date().toISOString(),
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return row;
  });
}

export async function removeVoteParticipant(ctx: any, userId: number, campaignIdValue: unknown, participantIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const participantId = positiveInt(participantIdValue, 'participantId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    await trx('vote_participants').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: participantId, participant_status: 'ACTIVE' }).update({
      participant_status: 'REMOVED',
      removed_by: userId,
      removed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue, campaign_id: campaignId, actor_user_id: userId,
      action_type: 'PARTICIPANT_REMOVE', target_type: 'vote_participant', target_id: String(participantId),
      occurred_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return { id: participantId, participantStatus: 'REMOVED' };
  });
}

export async function getVoteSubmitContext(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    await assertParticipantEligibility(trx, {
      tenantId: tenantIdValue,
      campaignId,
      voterId: userId,
      participantScopeMode: String(campaign.participant_scope_mode || 'ALL_TENANT') as 'ALL_TENANT' | 'ASSIGNED',
    });
    const options = await trx('vote_options').where({ tenant_id: tenantIdValue, campaign_id: campaignId, is_deleted: false }).orderBy('display_order').orderBy('id');
    const validity = await trx('vote_ballot_validities').where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId }).first();
    const retryGrant = await trx('vote_retry_grants')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, user_id: userId, grant_status: 'GRANTED' })
      .orderBy('granted_at', 'desc')
      .first();
    return {
      campaign: normalizeCampaign(campaign),
      options: options.map((item: any) => ({
        id: Number(item.id),
        title: item.title,
        description: item.description || '',
        displayOrder: item.display_order,
        imageAssetId: item.image_asset_id ? Number(item.image_asset_id) : null,
        imageUrl: item.image_asset_id ? `/api/storage/files/${item.image_asset_id}/download` : null,
      })),
      ownBallotSubmitted: Boolean(validity?.valid_ballot_id),
      retryGrantId: retryGrant ? Number(retryGrant.id) : null,
    };
  });
}

export async function submitVote(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const data = payload(body);
  const selections = Array.isArray(data.selections) ? data.selections.map((item: any) => ({
    optionId: Number(item?.optionId),
    rankPosition: item?.rankPosition === null || item?.rankPosition === undefined ? null : Number(item.rankPosition),
  })) : [];
  const retryGrantId = data.retryGrantId === null || data.retryGrantId === undefined || data.retryGrantId === '' ? null : Number(data.retryGrantId);
  return submitBallot({
    tenantId: tenantIdValue,
    campaignId,
    voterId: userId,
    selections,
    retryGrantId,
  });
}

async function listTenantUserRows(tenantIdValue: number, search = '') {
  const query = strapi.db.connection('user_tenants as ut')
    .innerJoin('user_tenants_user_lnk as utu', 'utu.user_tenant_id', 'ut.id')
    .innerJoin('user_tenants_tenant_lnk as utt', 'utt.user_tenant_id', 'ut.id')
    .innerJoin('up_users as u', 'u.id', 'utu.user_id')
    .where({ 'utt.tenant_id': tenantIdValue, 'ut.user_tenant_status': 'active', 'u.blocked': false })
    .select(['u.id', 'u.username', 'u.email', 'u.full_name'])
    .orderBy('u.full_name', 'asc')
    .limit(500);
  if (text(search)) {
    query.andWhere((builder: any) => {
      const keyword = `%${text(search)}%`;
      builder.whereILike('u.full_name', keyword).orWhereILike('u.username', keyword).orWhereILike('u.email', keyword);
    });
  }
  return (await query).map((item: any) => ({
    id: Number(item.id),
    username: item.username,
    email: item.email,
    fullName: item.full_name,
  }));
}

export async function listVoteTenantUsers(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  await strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
  });
  return listTenantUserRows(tenantIdValue, text(ctx.request?.query?.search));
}

export async function addVoteManager(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const targetUserId = positiveInt(payload(body).userId, 'userId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId, true);
    const users = await listTenantUserRows(tenantIdValue);
    if (!users.some((item) => item.id === targetUserId)) {
      throw new VoteCampaignError(400, 'Người dùng không có membership active trong tenant');
    }
    let existing = await trx('vote_managers')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, user_id: targetUserId })
      .first();
    if (existing?.assignment_status === 'ACTIVE') return { managerId: Number(existing.id), userId: targetUserId, role: existing.role };
    if (existing) {
      await trx('vote_managers').where({ id: existing.id }).update({
        role: 'CO_MANAGER',
        assignment_status: 'ACTIVE',
        assigned_by: userId,
        assigned_at: new Date().toISOString(),
        revoked_at: null,
        updated_at: new Date().toISOString(),
      });
    } else {
      const [created] = await trx('vote_managers').insert({
        tenant_id: tenantIdValue, campaign_id: campaignId, user_id: targetUserId,
        role: 'CO_MANAGER', assignment_status: 'ACTIVE', assigned_by: userId,
        assigned_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).returning(['id']);
      existing = { id: Number(created?.id) };
    }
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue, campaign_id: campaignId, actor_user_id: userId,
      action_type: 'CO_MANAGER_ASSIGN', target_type: 'vote_manager', target_id: String(existing.id),
      metadata: JSON.stringify({ targetUserId }), occurred_at: new Date().toISOString(),
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return { managerId: Number(existing.id), userId: targetUserId, role: 'CO_MANAGER' };
  });
}

export async function removeVoteManager(ctx: any, userId: number, campaignIdValue: unknown, managerUserIdValue: unknown) {
  return revokeCoManager({
    tenantId: tenantId(ctx),
    campaignId: positiveInt(campaignIdValue, 'campaignId'),
    actorUserId: userId,
    targetUserId: positiveInt(managerUserIdValue, 'managerUserId'),
  });
}

async function loadVoteBallots(trx: any, tenantIdValue: number, campaignId: number) {
  const rows = await trx('vote_ballots as b')
    .leftJoin('up_users as u', 'u.id', 'b.voter_id')
    .where({ 'b.tenant_id': tenantIdValue, 'b.campaign_id': campaignId })
    .select([
      'b.id', 'b.voter_id', 'b.invalidation_status', 'b.submitted_at', 'b.invalidated_at',
      'b.invalidation_reason', 'b.source_retry_grant_id', 'u.full_name', 'u.username', 'u.email',
    ])
    .orderBy('b.submitted_at', 'desc');
  const ballotIds = rows.map((item: any) => Number(item.id));
  const items = ballotIds.length
    ? await trx('vote_ballot_items as bi')
        .innerJoin('vote_options as o', function join(this: any) {
          this.on('o.id', 'bi.option_id').andOn('o.campaign_id', 'bi.campaign_id');
        })
        .whereIn('bi.ballot_id', ballotIds)
        .select(['bi.ballot_id', 'bi.option_id', 'bi.rank_position', 'bi.score_applied', 'o.title as option_title'])
    : [];
  const grants = await trx('vote_retry_grants')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId })
    .orderBy('granted_at', 'desc');
  const validities = await trx('vote_ballot_validities')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId })
    .select(['voter_id', 'valid_ballot_id']);
  return {
    ballots: rows.map((item: any) => ({
      id: Number(item.id),
      voter: { id: Number(item.voter_id), fullName: item.full_name, username: item.username, email: item.email },
      invalidationStatus: item.invalidation_status,
      submittedAt: item.submitted_at,
      invalidatedAt: item.invalidated_at,
      invalidationReason: item.invalidation_reason,
      sourceRetryGrantId: item.source_retry_grant_id,
      isCurrentValid: validities.some((validity: any) => Number(validity.voter_id) === Number(item.voter_id) && Number(validity.valid_ballot_id) === Number(item.id)),
      voterHasCurrentValidBallot: validities.some((validity: any) => Number(validity.voter_id) === Number(item.voter_id) && Boolean(validity.valid_ballot_id)),
      items: items.filter((row: any) => Number(row.ballot_id) === Number(item.id)).map((row: any) => ({
        optionId: Number(row.option_id),
        optionTitle: row.option_title,
        rankPosition: row.rank_position,
        score: Number(row.score_applied || 0),
      })),
    })),
    grants: grants.map((item: any) => ({
      id: Number(item.id),
      userId: Number(item.user_id),
      status: item.grant_status,
      reason: item.reason,
      grantedAt: item.granted_at,
      consumedAt: item.consumed_at,
      revokedAt: item.revoked_at,
    })),
  };
}

export async function listVoteBallots(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    return loadVoteBallots(trx, tenantIdValue, campaignId);
  });
}

export async function invalidateVoteBallot(ctx: any, userId: number, campaignIdValue: unknown, ballotIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const ballotId = positiveInt(ballotIdValue, 'ballotId');
  const ballot = await strapi.db.connection('vote_ballots')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: ballotId })
    .first();
  if (!ballot) throw new VoteCampaignError(404, 'Không tìm thấy phiếu');
  return invalidateBallot({
    tenantId: tenantIdValue,
    campaignId,
    voterId: Number(ballot.voter_id),
    ballotId,
    actorUserId: userId,
    reason: text(payload(body).reason),
  });
}

export async function createVoteRetryGrant(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const data = payload(body);
  return grantRetry({
    tenantId: tenantId(ctx),
    campaignId: positiveInt(campaignIdValue, 'campaignId'),
    voterId: positiveInt(data.userId, 'userId'),
    actorUserId: userId,
    reason: text(data.reason),
  });
}

export async function revokeVoteRetryGrant(ctx: any, userId: number, campaignIdValue: unknown, grantIdValue: unknown, body: any) {
  const data = payload(body);
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const grantId = positiveInt(grantIdValue, 'grantId');
  const grant = await strapi.db.connection('vote_retry_grants')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: grantId })
    .first();
  if (!grant) throw new VoteCampaignError(404, 'Không tìm thấy quyền bình chọn lại');
  return revokeRetryGrant({
    tenantId: tenantIdValue,
    campaignId,
    grantId,
    voterId: Number(grant.user_id),
    actorUserId: userId,
    reason: text(data.reason),
  });
}

async function calculateVoteResults(trx: any, tenantIdValue: number, campaignId: number) {
  const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).first();
  if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
  const options = await trx('vote_options')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId })
    .select(['id', 'title', 'description', 'display_order', 'is_deleted']);
  const validItems = await trx('vote_ballot_validities as v')
    .innerJoin('vote_ballot_items as bi', function join(this: any) {
      this.on('bi.ballot_id', 'v.valid_ballot_id').andOn('bi.campaign_id', 'v.campaign_id');
    })
    .innerJoin('vote_options as o', function join(this: any) {
      this.on('o.id', 'bi.option_id').andOn('o.campaign_id', 'bi.campaign_id');
    })
    .where({ 'v.tenant_id': tenantIdValue, 'v.campaign_id': campaignId, 'o.is_deleted': false })
    .whereNotNull('v.valid_ballot_id')
    .select(['o.id', 'o.title', 'bi.score_applied']);
  const totals = new Map<number, { votes: number; score: number }>();
  for (const row of validItems) {
    const optionId = Number(row.id);
    const current = totals.get(optionId) || { votes: 0, score: 0 };
    current.votes += 1;
    current.score += Number(row.score_applied || 0);
    totals.set(optionId, current);
  }
  const rows = options.filter((item: any) => !item.is_deleted).map((item: any) => ({
    optionId: Number(item.id),
    title: item.title,
    description: item.description,
    votes: totals.get(Number(item.id))?.votes || 0,
    score: totals.get(Number(item.id))?.score || 0,
    rank: 0,
  }));
  const metric = campaign.vote_type === 'RANKED' ? 'score' : 'votes';
  rows.sort((left: any, right: any) => right[metric] - left[metric] || left.optionId - right.optionId);
  let rank = 0;
  let previousValue: number | null = null;
  rows.forEach((item: any, index: number) => {
    const value = Number(item[metric]);
    if (previousValue === null || value !== previousValue) rank = index + 1;
    item.rank = rank;
    previousValue = value;
  });
  const ballotCount = await trx('vote_ballot_validities')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId })
    .whereNotNull('valid_ballot_id')
    .count('* as count')
    .first();
  return { campaign: normalizeCampaign(campaign), ballotCount: Number(ballotCount?.count || 0), rows };
}

export async function getVoteResults(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    return calculateVoteResults(trx, tenantIdValue, campaignId);
  });
}

export async function getVoteParticipantView(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    const campaign = await trx('vote_campaigns')
      .where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false })
      .first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    await assertParticipantEligibility(trx, {
      tenantId: tenantIdValue,
      campaignId,
      voterId: userId,
      participantScopeMode: String(campaign.participant_scope_mode || 'ALL_TENANT') as 'ALL_TENANT' | 'ASSIGNED',
    });

    const ownValidity = await trx('vote_ballot_validities')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .first();
    const ownBallot = await trx('vote_ballots')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .orderBy('submitted_at', 'desc')
      .first();
    if (ownBallot) {
      ownBallot.items = await trx('vote_ballot_items as bi')
        .innerJoin('vote_options as o', function join(this: any) {
          this.on('o.id', 'bi.option_id').andOn('o.campaign_id', 'bi.campaign_id');
        })
        .where({ 'bi.tenant_id': tenantIdValue, 'bi.campaign_id': campaignId, 'bi.ballot_id': Number(ownBallot.id) })
        .select(['bi.option_id', 'o.title as option_title', 'o.image_asset_id', 'o.description as option_description', 'bi.rank_position', 'bi.score_applied']);
    }
    const retryGrant = await trx('vote_retry_grants')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, user_id: userId, grant_status: 'GRANTED' })
      .orderBy('granted_at', 'desc')
      .first();
    const clockResult = await trx.raw('select clock_timestamp() as now');
    const now = new Date(clockResult?.rows?.[0]?.now || new Date().toISOString());
    const hasValidBallot = Boolean(ownValidity?.valid_ballot_id);
    const canAcceptBallot = isCampaignOpen(campaign, now);
    const canRetry = Boolean(
      !hasValidBallot
      && ownValidity?.has_historical_ballot
      && ownBallot?.invalidation_status === 'INVALIDATED'
      && retryGrant
      && canAcceptBallot,
    );
    const canSubmit = Boolean(!hasValidBallot && !ownValidity?.has_historical_ballot && canAcceptBallot);

    const aggregate = campaign.result_published
      ? await calculateVoteResults(trx, tenantIdValue, campaignId)
      : null;
    let publishedBallots: any[] = [];
    if (campaign.identity_detail_published) {
      const validRows = await trx('vote_ballot_validities as v')
        .innerJoin('vote_ballots as b', function join(this: any) {
          this.on('b.id', 'v.valid_ballot_id').andOn('b.campaign_id', 'v.campaign_id');
        })
        .innerJoin('up_users as u', 'u.id', 'b.voter_id')
        .where({ 'v.tenant_id': tenantIdValue, 'v.campaign_id': campaignId })
        .whereNotNull('v.valid_ballot_id')
        .select(['b.id', 'b.voter_id', 'b.submitted_at', 'u.full_name', 'u.username', 'u.email'])
        .orderBy('b.submitted_at', 'desc');
      const allItems = validRows.length
        ? await trx('vote_ballot_items as bi')
            .innerJoin('vote_options as o', 'o.id', 'bi.option_id')
            .whereIn('bi.ballot_id', validRows.map((row: any) => Number(row.id)))
            .select(['bi.ballot_id', 'bi.option_id', 'bi.rank_position', 'bi.score_applied', 'o.title as option_title'])
        : [];
      publishedBallots = validRows.map((row: any) => ({
        id: Number(row.id),
        voter: { id: Number(row.voter_id), fullName: row.full_name, username: row.username, email: row.email },
        submittedAt: row.submitted_at,
        items: allItems.filter((item: any) => Number(item.ballot_id) === Number(row.id)).map((item: any) => ({
          optionId: Number(item.option_id),
          optionTitle: item.option_title,
          rankPosition: item.rank_position,
          score: Number(item.score_applied || 0),
        })),
      }));
    }
    return {
      campaign: normalizeCampaign(campaign),
      ownBallot: ownBallot ? {
        id: Number(ownBallot.id),
        submittedAt: ownBallot.submitted_at,
        status: ownBallot.invalidation_status,
        invalidatedAt: ownBallot.invalidated_at,
        invalidationReason: ownBallot.invalidation_reason,
        items: ownBallot.items.map((item: any) => ({
          optionId: Number(item.option_id),
          optionTitle: item.option_title,
          optionDescription: item.option_description || '',
          imageAssetId: item.image_asset_id ? Number(item.image_asset_id) : null,
          imageUrl: item.image_asset_id ? `/api/storage/files/${item.image_asset_id}/download` : null,
          rankPosition: item.rank_position,
          score: Number(item.score_applied || 0),
        })),
      } : null,
      personal: {
        status: hasValidBallot
          ? 'VALID_BALLOT'
          : canRetry
            ? 'RETRY_AVAILABLE'
            : ownBallot?.invalidation_status === 'INVALIDATED'
              ? 'INVALIDATED_NO_GRANT'
              : canAcceptBallot
                ? 'NOT_SUBMITTED'
                : 'CAMPAIGN_CLOSED',
        canSubmit,
        canRetry,
        canAcceptBallot,
        retryGrantId: retryGrant ? Number(retryGrant.id) : null,
      },
      aggregate,
      publishedBallots,
    };
  });
}

export async function listVoteAuditLogs(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const rows = await trx('vote_audit_logs as a')
      .leftJoin('up_users as u', 'u.id', 'a.actor_user_id')
      .where({ 'a.tenant_id': tenantIdValue, 'a.campaign_id': campaignId })
      .select(['a.*', 'u.full_name as actor_full_name', 'u.email as actor_email', 'u.username as actor_username'])
      .orderBy('a.occurred_at', 'desc')
      .limit(500);
    return rows.map((item: any) => ({
      id: Number(item.id),
      actionType: item.action_type,
      targetType: item.target_type,
      targetId: item.target_id,
      actor: { id: Number(item.actor_user_id), fullName: item.actor_full_name, username: item.actor_username, email: item.actor_email },
      reason: item.reason,
      beforeData: item.before_data,
      afterData: item.after_data,
      metadata: item.metadata,
      occurredAt: item.occurred_at,
    }));
  });
}

export async function exportVoteCampaign(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const [results, ballots] = await Promise.all([
      calculateVoteResults(trx, tenantIdValue, campaignId),
      loadVoteBallots(trx, tenantIdValue, campaignId),
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(results.rows.map((item: any) => ({
      Hang: item.rank,
      'Doi tuong': item.title,
      'Luot chon': item.votes,
      Diem: item.score,
    }))), 'Ket qua');
    const detailRows = ballots.ballots.flatMap((ballot: any) => ballot.items.map((item: any) => ({
      'Phieu ID': ballot.id,
      'Nguoi binh chon': ballot.voter.fullName || ballot.voter.username || ballot.voter.email,
      'Email': ballot.voter.email || '',
      'Trang thai': ballot.invalidationStatus,
      'Thoi diem': ballot.submittedAt,
      'Lua chon': item.optionTitle,
      'Thu hang': item.rankPosition || '',
      'Diem': item.score,
    })));
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(detailRows), 'Phieu chi tiet');
    await trx('vote_audit_logs').insert({
      tenant_id: tenantIdValue, campaign_id: campaignId, actor_user_id: userId,
      action_type: 'RESULT_EXPORT', target_type: 'vote_campaign', target_id: String(campaignId),
      metadata: JSON.stringify({ ballotCount: ballots.ballots.length }),
      occurred_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return {
      fileName: `vote-campaign-${campaignId}.xlsx`,
      buffer: XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer,
    };
  });
}
