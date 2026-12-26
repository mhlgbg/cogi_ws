import { resolveCurrentTenantId } from '../../../utils/tenant-scope';
import XLSX from 'xlsx';
import { mergeTenantWhere } from '../../../utils/tenant-scope';
import {
  assertCampaignOpenForSubmit,
  assertManagerAccess,
  assertParticipantEligibility,
  closeCampaign,
  grantRetry,
  invalidateBallot,
  revokeCoManager,
  revokeRetryGrant,
} from '../../../services/vote-foundation';

type VoteType = 'SINGLE' | 'MULTIPLE' | 'RANKED';
type CompletionPolicy = 'ALL_REQUIRED' | 'ALLOW_PARTIAL';
type DisplayMode = 'TEXT_LIST' | 'IMAGE_LIST' | 'IMAGE_GRID';

class VoteCampaignError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TENANT_CONFIG_UID = 'api::tenant-config.tenant-config';
const DEFAULT_PRESENTATION_CONFIG = { layout: 'list', showImage: true, showDescription: true };

function presentationKey(campaignId: number) {
  return `vote.campaign.${campaignId}.presentation`;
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

function parseJsonSafely(value: unknown): any {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}

function iso(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new VoteCampaignError(400, 'Thời gian không hợp lệ');
  return date.toISOString();
}

function normalizePresentationConfig(value: unknown) {
  const raw = parseJsonSafely(value);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_PRESENTATION_CONFIG };
  const input = raw as Record<string, unknown>;
  return {
    layout: ['list', 'grid', 'cards'].includes(String(input.layout)) ? String(input.layout) : 'list',
    showImage: typeof input.showImage === 'boolean' ? input.showImage : true,
    showDescription: typeof input.showDescription === 'boolean' ? input.showDescription : true,
  };
}

async function loadPresentationConfig(tenantIdValue: number, campaignId: number, trx?: any) {
  const row = await strapi.db.query(TENANT_CONFIG_UID).findOne({
    where: mergeTenantWhere({ key: { $eq: presentationKey(campaignId) } }, tenantIdValue),
    select: ['id', 'jsonContent'],
    ...(trx ? { transacting: trx } : {}),
  } as any);
  return normalizePresentationConfig(row?.jsonContent);
}

async function savePresentationConfig(trx: any, tenantIdValue: number, campaignId: number, value: unknown) {
  const config = normalizePresentationConfig(value);
  const key = presentationKey(campaignId);
  const existing = await strapi.db.query(TENANT_CONFIG_UID).findOne({
    where: mergeTenantWhere({ key: { $eq: key } }, tenantIdValue),
    select: ['id'],
    transacting: trx,
  } as any);
  const data = {
    key,
    description: `Vote campaign ${campaignId} ballot presentation`,
    jsonContent: config,
    tenant: tenantIdValue,
  };
  if (existing?.id) {
    await strapi.db.query(TENANT_CONFIG_UID).update({ where: { id: existing.id }, data, transacting: trx } as any);
  } else {
    await strapi.db.query(TENANT_CONFIG_UID).create({ data, transacting: trx } as any);
  }
  return config;
}

function normalizeRankWeights(raw: unknown, rankCount: number): Record<number, number> {
  const parsed = parseJsonSafely(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new VoteCampaignError(400, 'Cấu hình điểm xếp hạng không hợp lệ');
  }
  const result: Record<number, number> = {};
  for (let rank = 1; rank <= rankCount; rank += 1) {
    const rawScore = (parsed as any)[rank] ?? (parsed as any)[String(rank)];
    const score = typeof rawScore === 'number' ? rawScore : Number(String(rawScore ?? '').trim());
    if (!Number.isFinite(score) || score < 0) {
      throw new VoteCampaignError(400, `Điểm cho hạng ${rank} không hợp lệ`);
    }
    result[rank] = score;
  }
  return result;
}

function normalizeCampaign(row: any) {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description || '',
    completionPolicy: row.completion_policy || 'ALL_REQUIRED',
    campaignStatus: row.campaign_status,
    openMode: row.open_mode,
    participantScopeMode: row.participant_scope_mode,
    resultPublished: Boolean(row.result_published),
    identityDetailPublished: Boolean(row.identity_detail_published),
    startAt: row.start_at,
    endAt: row.end_at,
    coreConfigLockedAt: row.core_config_locked_at,
    configRevision: Number(row.config_revision || 1),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeCategory(row: any) {
  const parsedRankWeights = parseJsonSafely(row.rank_weights);
  return {
    id: Number(row.id),
    campaignId: Number(row.campaign_id),
    title: row.title,
    description: row.description || '',
    sortOrder: Number(row.sort_order || 0),
    voteType: row.vote_type,
    minSelections: row.min_selections,
    maxSelections: row.max_selections,
    rankCount: row.rank_count,
    rankWeights: parsedRankWeights && typeof parsedRankWeights === 'object' && !Array.isArray(parsedRankWeights)
      ? parsedRankWeights
      : null,
    isRequired: Boolean(row.is_required),
    displayMode: parseDisplayMode(row.display_mode || 'TEXT_LIST'),
  };
}

function normalizeOption(row: any) {
  return {
    id: Number(row.id),
    campaignId: Number(row.campaign_id),
    categoryId: Number(row.category_id),
    code: row.code || null,
    title: row.title,
    description: row.description || '',
    displayOrder: Number(row.display_order || 0),
    imageAssetId: row.image_asset_id ? Number(row.image_asset_id) : null,
    imageUrl: row.image_asset_id ? `/api/storage/files/${row.image_asset_id}/download` : null,
  };
}

function tenantId(ctx: any): number {
  return positiveInt(resolveCurrentTenantId(ctx), 'tenant');
}

function parseCompletionPolicy(value: unknown): CompletionPolicy {
  const policy = text(value).toUpperCase() || 'ALL_REQUIRED';
  if (!['ALL_REQUIRED', 'ALLOW_PARTIAL'].includes(policy)) {
    throw new VoteCampaignError(400, 'completionPolicy không hợp lệ');
  }
  return policy as CompletionPolicy;
}

function parseVoteType(value: unknown): VoteType {
  const voteType = text(value).toUpperCase();
  if (!['SINGLE', 'MULTIPLE', 'RANKED'].includes(voteType)) {
    throw new VoteCampaignError(400, 'Hình thức bình chọn không hợp lệ');
  }
  return voteType as VoteType;
}

function parseDisplayMode(value: unknown): DisplayMode {
  const displayMode = text(value).toUpperCase() || 'TEXT_LIST';
  if (!['TEXT_LIST', 'IMAGE_LIST', 'IMAGE_GRID'].includes(displayMode)) {
    throw new VoteCampaignError(400, 'Kiểu hiển thị hạng mục không hợp lệ');
  }
  return displayMode as DisplayMode;
}

function parseParticipantScopeMode(value: unknown): 'ALL_TENANT' | 'ASSIGNED' {
  const mode = text(value).toUpperCase();
  if (!['ALL_TENANT', 'ASSIGNED'].includes(mode)) throw new VoteCampaignError(400, 'Phạm vi người tham gia không hợp lệ');
  return mode as 'ALL_TENANT' | 'ASSIGNED';
}

function parseCategoryInput(input: any, index: number) {
  const voteType = parseVoteType(input.voteType);
  const displayMode = parseDisplayMode(input.displayMode || 'TEXT_LIST');
  const title = text(input.title);
  if (!title) throw new VoteCampaignError(400, `title của hạng mục #${index + 1} là bắt buộc`);
  const minSelections = input.minSelections === '' || input.minSelections === null || input.minSelections === undefined
    ? null
    : positiveInt(input.minSelections, `categories[${index}].minSelections`);
  const maxSelections = input.maxSelections === '' || input.maxSelections === null || input.maxSelections === undefined
    ? null
    : positiveInt(input.maxSelections, `categories[${index}].maxSelections`);
  const rankCount = input.rankCount === '' || input.rankCount === null || input.rankCount === undefined
    ? null
    : positiveInt(input.rankCount, `categories[${index}].rankCount`);
  const rankWeights = voteType === 'RANKED'
    ? normalizeRankWeights(input.rankWeights, positiveInt(rankCount, `categories[${index}].rankCount`))
    : null;

  if (voteType === 'SINGLE') {
    return {
      title,
      description: text(input.description) || null,
      sortOrder: Number.isInteger(Number(input.sortOrder)) ? Number(input.sortOrder) : index,
      voteType,
      minSelections: 1,
      maxSelections: 1,
      rankCount: null,
      rankWeights: null,
      isRequired: input.isRequired === undefined ? true : Boolean(input.isRequired),
      displayMode,
    };
  }
  if (voteType === 'MULTIPLE') {
    const min = minSelections || 1;
    const max = maxSelections || min;
    if (max < min) throw new VoteCampaignError(400, `maxSelections phải >= minSelections ở hạng mục #${index + 1}`);
    return {
      title,
      description: text(input.description) || null,
      sortOrder: Number.isInteger(Number(input.sortOrder)) ? Number(input.sortOrder) : index,
      voteType,
      minSelections: min,
      maxSelections: max,
      rankCount: null,
      rankWeights: null,
      isRequired: input.isRequired === undefined ? true : Boolean(input.isRequired),
      displayMode,
    };
  }
  return {
    title,
    description: text(input.description) || null,
    sortOrder: Number.isInteger(Number(input.sortOrder)) ? Number(input.sortOrder) : index,
    voteType,
    minSelections: null,
    maxSelections: null,
    rankCount: rankCount,
    rankWeights,
    isRequired: input.isRequired === undefined ? true : Boolean(input.isRequired),
    displayMode,
  };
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

async function ensureCampaignManager(trx: any, tenantIdValue: number, campaignId: number, userId: number, requireCreator = false) {
  await assertManagerAccess({ tenantId: tenantIdValue, campaignId, userId, requireCreator, trx });
}

async function bumpCampaignRevision(trx: any, tenantIdValue: number, campaignId: number, bumpConfigRevision = true) {
  const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
  if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
  const updates: Record<string, unknown> = {
    revision: Number(campaign.revision || 0) + 1,
    updated_at: new Date().toISOString(),
  };
  if (bumpConfigRevision) {
    updates.config_revision = Number(campaign.config_revision || 1) + 1;
  }
  await trx('vote_campaigns').where({ id: campaignId, tenant_id: tenantIdValue }).update(updates);
}

async function validateCampaignReadyForOpen(trx: any, tenantIdValue: number, campaignId: number) {
  const categories = await trx('vote_categories')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId, is_deleted: false })
    .orderBy('sort_order')
    .orderBy('id');
  if (!categories.length) throw new VoteCampaignError(400, 'Chiến dịch phải có ít nhất một hạng mục');

  const options = await trx('vote_options')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId, is_deleted: false })
    .select(['id', 'category_id']);
  const optionCountByCategory = new Map<number, number>();
  for (const option of options) {
    const key = Number(option.category_id);
    optionCountByCategory.set(key, (optionCountByCategory.get(key) || 0) + 1);
  }

  for (const category of categories) {
    const count = optionCountByCategory.get(Number(category.id)) || 0;
    if (count < 1) throw new VoteCampaignError(400, `Hạng mục "${category.title}" chưa có phương án`);
    if (String(category.vote_type) === 'MULTIPLE' && count < Number(category.min_selections || 1)) {
      throw new VoteCampaignError(400, `Hạng mục "${category.title}" thiếu phương án để đạt minSelections`);
    }
    if (String(category.vote_type) === 'RANKED' && count < Number(category.rank_count || 0)) {
      throw new VoteCampaignError(400, `Hạng mục "${category.title}" thiếu phương án để xếp hạng`);
    }
  }
}

async function loadCampaignStructure(trx: any, tenantIdValue: number, campaignId: number, includeDeleted = false) {
  const categories = await trx('vote_categories')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId, ...(includeDeleted ? {} : { is_deleted: false }) })
    .orderBy('sort_order')
    .orderBy('id');
  const options = await trx('vote_options')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId, ...(includeDeleted ? {} : { is_deleted: false }) })
    .orderBy('display_order')
    .orderBy('id');
  const optionsByCategory = new Map<number, any[]>();
  for (const option of options) {
    const key = Number(option.category_id);
    if (!optionsByCategory.has(key)) optionsByCategory.set(key, []);
    optionsByCategory.get(key)?.push(normalizeOption(option));
  }
  return categories.map((category: any) => ({
    ...normalizeCategory(category),
    options: optionsByCategory.get(Number(category.id)) || [],
  }));
}

function parseDraftSelections(raw: any): Record<number, Array<{ optionId: number; rank: number | null }>> {
  const value = parseJsonSafely(raw);
  const categories = Array.isArray(value?.categories) ? value.categories : [];
  const result: Record<number, Array<{ optionId: number; rank: number | null }>> = {};
  for (const category of categories) {
    const categoryId = Number(category?.categoryId);
    if (!Number.isInteger(categoryId) || categoryId <= 0 || result[categoryId]) continue;
    const selections = Array.isArray(category?.selections) ? category.selections : [];
    result[categoryId] = selections
      .map((item: any) => ({
        optionId: Number(item?.optionId),
        rank: item?.rank === null || item?.rank === undefined ? null : Number(item.rank),
      }))
      .filter((item: any) => Number.isInteger(item.optionId) && item.optionId > 0);
  }
  return result;
}

function buildDraftSelectionSnapshot(categories: Array<{ categoryId: number; selections: any[] }>) {
  return {
    categories: categories.map((category) => ({
      categoryId: Number(category.categoryId),
      selections: (Array.isArray(category.selections) ? category.selections : []).map((selection) => ({
        optionId: Number(selection.optionId),
        rank: selection.rank === null || selection.rank === undefined ? null : Number(selection.rank),
      })),
    })),
  };
}

function validateDraftPayloadAgainstScope(
  categories: any[],
  selectionMap: Record<number, Array<{ optionId: number; rank: number | null }>>,
) {
  const categoryMap = new Map(categories.map((category) => [Number(category.id), category]));
  const optionByCategory = new Map<number, Set<number>>();
  for (const category of categories) {
    optionByCategory.set(Number(category.id), new Set((category.options || []).map((option: any) => Number(option.id))));
  }

  for (const [categoryIdRaw, selections] of Object.entries(selectionMap)) {
    const categoryId = Number(categoryIdRaw);
    const category = categoryMap.get(categoryId);
    if (!category) throw new VoteCampaignError(400, `Hạng mục ${categoryId} không hợp lệ`);
    const seenOption = new Set<number>();
    const seenRank = new Set<number>();
    for (const selection of selections) {
      const optionId = Number(selection.optionId);
      if (seenOption.has(optionId)) throw new VoteCampaignError(400, `Trùng phương án ở hạng mục ${category.title}`);
      seenOption.add(optionId);
      if (!optionByCategory.get(categoryId)?.has(optionId)) {
        throw new VoteCampaignError(400, `Phương án ${optionId} không thuộc hạng mục ${category.title}`);
      }
      if (selection.rank !== null) {
        if (!Number.isInteger(selection.rank) || selection.rank <= 0) {
          throw new VoteCampaignError(400, `Thứ hạng không hợp lệ ở hạng mục ${category.title}`);
        }
        if (seenRank.has(selection.rank)) throw new VoteCampaignError(400, `Trùng thứ hạng ở hạng mục ${category.title}`);
        seenRank.add(selection.rank);
      }
      if (category.voteType !== 'RANKED' && selection.rank !== null) {
        throw new VoteCampaignError(400, `Hạng mục ${category.title} không hỗ trợ xếp hạng`);
      }
    }
    if (category.voteType === 'MULTIPLE' && category.maxSelections && selections.length > Number(category.maxSelections)) {
      throw new VoteCampaignError(400, `Hạng mục ${category.title} vượt quá maxSelections`);
    }
    if (category.voteType === 'RANKED' && category.rankCount && selections.length > Number(category.rankCount)) {
      throw new VoteCampaignError(400, `Hạng mục ${category.title} vượt quá số hạng cho phép`);
    }
  }
}

function validateSelectionsForSubmit(campaign: any, categories: any[], selectionMap: Record<number, Array<{ optionId: number; rank: number | null }>>) {
  const completionPolicy = String(campaign.completionPolicy || campaign.completion_policy || 'ALL_REQUIRED');
  let answeredCategoryCount = 0;
  const finalItems: Array<{ categoryId: number; optionId: number; rankPosition: number | null; scoreApplied: number; selectionOrder: number }> = [];

  for (const category of categories) {
    const selections = selectionMap[Number(category.id)] || [];
    const voteType = String(category.voteType || category.vote_type) as VoteType;
    const isRequired = Boolean(category.isRequired ?? category.is_required);
    const minSelections = Number((category.minSelections ?? category.min_selections) || 0);
    const maxSelections = Number((category.maxSelections ?? category.max_selections) || 0);
    const rankCount = Number((category.rankCount ?? category.rank_count) || 0);
    const rawRankWeights = category.rankWeights ?? category.rank_weights ?? {};
    const parsedRankWeights = parseJsonSafely(rawRankWeights);
    const rankWeights = parsedRankWeights && typeof parsedRankWeights === 'object' && !Array.isArray(parsedRankWeights)
      ? parsedRankWeights
      : rawRankWeights;

    if (selections.length > 0) answeredCategoryCount += 1;

    const requiredByPolicy = completionPolicy === 'ALL_REQUIRED' ? true : isRequired;
    if (!selections.length) {
      if (requiredByPolicy) throw new VoteCampaignError(400, `Hạng mục "${category.title}" là bắt buộc`);
      continue;
    }

    if (voteType === 'SINGLE' && selections.length !== 1) {
      throw new VoteCampaignError(400, `Hạng mục "${category.title}" phải chọn đúng 1 phương án`);
    }
    if (voteType === 'MULTIPLE') {
      if (minSelections > 0 && selections.length < minSelections) {
        throw new VoteCampaignError(400, `Hạng mục "${category.title}" chưa đủ số lượng tối thiểu`);
      }
      if (maxSelections > 0 && selections.length > maxSelections) {
        throw new VoteCampaignError(400, `Hạng mục "${category.title}" vượt quá số lượng tối đa`);
      }
    }
    if (voteType === 'RANKED') {
      if (selections.length !== rankCount) {
        throw new VoteCampaignError(400, `Hạng mục "${category.title}" phải chọn đủ ${rankCount} thứ hạng`);
      }
      const seenRank = new Set<number>();
      for (const selection of selections) {
        const rank = Number(selection.rank);
        if (!Number.isInteger(rank) || rank < 1 || rank > rankCount) {
          throw new VoteCampaignError(400, `Thứ hạng không hợp lệ ở hạng mục "${category.title}"`);
        }
        if (seenRank.has(rank)) throw new VoteCampaignError(400, `Trùng thứ hạng ở hạng mục "${category.title}"`);
        seenRank.add(rank);
      }
    } else if (selections.some((selection) => selection.rank !== null)) {
      throw new VoteCampaignError(400, `Hạng mục "${category.title}" không chấp nhận rank`);
    }

    selections.forEach((selection, index) => {
      const rankPosition = selection.rank === null ? null : Number(selection.rank);
      const scoreApplied = voteType === 'RANKED'
        ? Number(rankWeights[String(rankPosition)] ?? rankWeights[rankPosition as any] ?? 0)
        : 1;
      if (voteType === 'RANKED' && (!Number.isFinite(scoreApplied) || scoreApplied < 0)) {
        throw new VoteCampaignError(500, `Cấu hình điểm hạng không hợp lệ ở hạng mục "${category.title}"`);
      }
      finalItems.push({
        categoryId: Number(category.id),
        optionId: Number(selection.optionId),
        rankPosition: voteType === 'RANKED' ? rankPosition : null,
        scoreApplied: voteType === 'RANKED' ? scoreApplied : 1,
        selectionOrder: index + 1,
      });
    });
  }

  if (answeredCategoryCount === 0) {
    throw new VoteCampaignError(400, 'Phiếu không được để trống hoàn toàn');
  }
  return finalItems;
}

async function upsertAndLockValidityRow(trx: any, tenantIdValue: number, campaignId: number, userId: number) {
  const nowIso = new Date().toISOString();
  await trx.raw(
    `
      insert into vote_ballot_validities (tenant_id, campaign_id, voter_id, valid_ballot_id, has_historical_ballot, revision, created_at, updated_at)
      values (?, ?, ?, null, false, 0, ?, ?)
      on conflict (tenant_id, campaign_id, voter_id) do nothing
    `,
    [tenantIdValue, campaignId, userId, nowIso, nowIso],
  );
  const validity = await trx('vote_ballot_validities')
    .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
    .forUpdate()
    .first();
  if (!validity) throw new VoteCampaignError(500, 'Không khóa được trạng thái hiệu lực phiếu');
  return validity;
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

async function insertAuditLog(trx: any, input: {
  tenantId: number;
  campaignId: number;
  actorUserId: number;
  actionType: string;
  targetType: string;
  targetId: string | number;
  reason?: string | null;
  beforeData?: unknown;
  afterData?: unknown;
  metadata?: unknown;
}) {
  await trx('vote_audit_logs').insert({
    tenant_id: input.tenantId,
    campaign_id: input.campaignId,
    actor_user_id: input.actorUserId,
    action_type: input.actionType,
    target_type: input.targetType,
    target_id: String(input.targetId),
    reason: text(input.reason) || null,
    before_data: input.beforeData ? JSON.stringify(input.beforeData) : null,
    after_data: input.afterData ? JSON.stringify(input.afterData) : null,
    metadata: input.metadata ? JSON.stringify(input.metadata) : null,
    occurred_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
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
    .whereNot('vc.campaign_status', 'DRAFT')
    .andWhere((builder: any) => {
      builder.where('vc.participant_scope_mode', 'ALL_TENANT').orWhereNotNull('vp.id');
    })
    .select('vc.*')
    .orderBy('vc.created_at', 'desc');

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
  const drafts = campaignIds.length
    ? await strapi.db.connection('vote_ballot_drafts')
        .where({ tenant_id: tenantIdValue, voter_id: userId })
        .whereIn('campaign_id', campaignIds)
        .select(['campaign_id', 'updated_at'])
    : [];
  const clockResult = await strapi.db.connection.raw('select clock_timestamp() as now');
  const now = new Date(clockResult?.rows?.[0]?.now || new Date().toISOString());

  return rows.map((row: any) => {
    const campaignId = Number(row.id);
    const validity = validities.find((item: any) => Number(item.campaign_id) === campaignId);
    const latestBallot = latestBallots.find((item: any) => Number(item.campaign_id) === campaignId);
    const retryGrant = grants.find((item: any) => Number(item.campaign_id) === campaignId);
    const draft = drafts.find((item: any) => Number(item.campaign_id) === campaignId);
    const hasValidBallot = Boolean(validity?.valid_ballot_id);
    const hasInvalidatedBallot = Boolean(validity?.has_historical_ballot && latestBallot && latestBallot.invalidation_status === 'INVALIDATED');
    const canAccept = String(row.campaign_status || '') === 'OPEN'
      && (!row.start_at || new Date(row.start_at).getTime() <= now.getTime())
      && (!row.end_at || new Date(row.end_at).getTime() >= now.getTime());
    const canRetry = hasInvalidatedBallot && !hasValidBallot && Boolean(retryGrant) && canAccept;
    const canSubmit = !hasValidBallot && (!validity?.has_historical_ballot || canRetry) && canAccept;
    const personalStatus = hasValidBallot
      ? 'VALID_BALLOT'
      : canRetry
        ? 'RETRY_AVAILABLE'
        : hasInvalidatedBallot
          ? 'INVALIDATED_NO_GRANT'
          : draft
            ? 'DRAFT_IN_PROGRESS'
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
      draftUpdatedAt: draft?.updated_at || null,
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
  const name = text(data.name);
  if (!name) throw new VoteCampaignError(400, 'Tên chiến dịch là bắt buộc');
  const participantScopeMode = parseParticipantScopeMode(data.participantScopeMode || 'ALL_TENANT');
  const completionPolicy = parseCompletionPolicy(data.completionPolicy || 'ALL_REQUIRED');
  const startAt = iso(data.startAt);
  const endAt = iso(data.endAt);
  if (startAt && endAt && new Date(endAt).getTime() < new Date(startAt).getTime()) {
    throw new VoteCampaignError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
  }

  const inputCategories = Array.isArray(data.categories) ? data.categories : [];
  const fallbackCategory = {
    title: 'Hạng mục mặc định',
    description: '',
    sortOrder: 0,
    voteType: parseVoteType(data.voteType || 'SINGLE'),
    minSelections: data.minSelections ?? null,
    maxSelections: data.maxSelections ?? null,
    rankCount: data.rankCount ?? null,
    rankWeights: data.rankScoreConfig ?? null,
    isRequired: true,
    displayMode: data.displayMode || 'TEXT_LIST',
  };
  const normalizedCategories = (inputCategories.length ? inputCategories : [fallbackCategory]).map(parseCategoryInput);

  return strapi.db.connection.transaction(async (trx: any) => {
    const nowIso = new Date().toISOString();
    const [created] = await trx('vote_campaigns')
      .insert({
        tenant_id: tenantIdValue,
        name,
        description: text(data.description) || null,
        completion_policy: completionPolicy,
        vote_type: normalizedCategories[0].voteType,
        min_selections: normalizedCategories[0].minSelections,
        max_selections: normalizedCategories[0].maxSelections,
        rank_count: normalizedCategories[0].rankCount,
        rank_score_config: normalizedCategories[0].rankWeights,
        campaign_status: 'DRAFT',
        open_mode: startAt ? 'SCHEDULED' : 'MANUAL',
        participant_scope_mode: participantScopeMode,
        result_published: Boolean(data.resultPublished),
        identity_detail_published: Boolean(data.identityDetailPublished),
        start_at: startAt,
        end_at: endAt,
        config_revision: 1,
        revision: 0,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .returning(['id']);

    const campaignId = Number(created?.id || 0);
    if (!campaignId) throw new VoteCampaignError(500, 'Không tạo được chiến dịch');

    for (const category of normalizedCategories) {
      await trx('vote_categories').insert({
        tenant_id: tenantIdValue,
        campaign_id: campaignId,
        title: category.title,
        description: category.description,
        sort_order: category.sortOrder,
        vote_type: category.voteType,
        min_selections: category.minSelections,
        max_selections: category.maxSelections,
        rank_count: category.rankCount,
        rank_weights: category.rankWeights ? JSON.stringify(category.rankWeights) : null,
        is_required: category.isRequired,
        display_mode: category.displayMode,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    await trx('vote_managers').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      user_id: userId,
      role: 'CREATOR',
      assignment_status: 'ACTIVE',
      assigned_by: userId,
      assigned_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    });

    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'CAMPAIGN_CREATE',
      targetType: 'vote_campaign',
      targetId: campaignId,
      metadata: { categoryCount: normalizedCategories.length, completionPolicy },
    });

    return normalizeCampaign(await trx('vote_campaigns').where({ id: campaignId }).first());
  });
}

export async function getVoteCampaignDetail(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    const participants = await trx('vote_participants').where({ tenant_id: tenantIdValue, campaign_id: campaignId, participant_status: 'ACTIVE' }).orderBy('id');
    const managers = await trx('vote_managers').where({ tenant_id: tenantIdValue, campaign_id: campaignId, assignment_status: 'ACTIVE' }).orderBy('id');
    const ballotCount = await trx('vote_ballot_validities')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId })
      .whereNotNull('valid_ballot_id')
      .count('* as count')
      .first();
    const categories = await loadCampaignStructure(trx, tenantIdValue, campaignId);

    return {
      campaign: normalizeCampaign(campaign),
      presentationConfig: await loadPresentationConfig(tenantIdValue, campaignId, trx),
      categories,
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
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    return {
      campaign: normalizeCampaign(campaign),
      presentationConfig: await loadPresentationConfig(tenantIdValue, campaignId, trx),
      categories: await loadCampaignStructure(trx, tenantIdValue, campaignId),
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
      participant_scope_mode: data.participantScopeMode ? parseParticipantScopeMode(data.participantScopeMode) : campaign.participant_scope_mode,
      result_published: Object.prototype.hasOwnProperty.call(data, 'resultPublished') ? Boolean(data.resultPublished) : campaign.result_published,
      identity_detail_published: Object.prototype.hasOwnProperty.call(data, 'identityDetailPublished') ? Boolean(data.identityDetailPublished) : campaign.identity_detail_published,
      updated_at: new Date().toISOString(),
    };

    if (Object.prototype.hasOwnProperty.call(data, 'completionPolicy')) {
      const next = parseCompletionPolicy(data.completionPolicy);
      if (campaign.core_config_locked_at && next !== String(campaign.completion_policy)) {
        throw new VoteCampaignError(409, 'completionPolicy đã bị khóa sau phiếu đầu tiên');
      }
      updates.completion_policy = next;
    }

    await trx('vote_campaigns').where({ id: campaignId, tenant_id: tenantIdValue }).update(updates);
    if (Object.prototype.hasOwnProperty.call(data, 'presentationConfig')) {
      await savePresentationConfig(trx, tenantIdValue, campaignId, data.presentationConfig);
    }

    const bumpConfigRevision = Object.prototype.hasOwnProperty.call(data, 'completionPolicy')
      && String(updates.completion_policy) !== String(campaign.completion_policy);
    if (bumpConfigRevision) {
      await bumpCampaignRevision(trx, tenantIdValue, campaignId, true);
    }

    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'CAMPAIGN_UPDATE',
      targetType: 'vote_campaign',
      targetId: campaignId,
      beforeData: campaign,
      afterData: updates,
    });
    return normalizeCampaign(await trx('vote_campaigns').where({ id: campaignId }).first());
  });
}

export async function addVoteCategory(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const data = payload(body);
  const parsed = parseCategoryInput(data, 0);
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    if (campaign.core_config_locked_at) throw new VoteCampaignError(409, 'Không thể thêm hạng mục sau khi đã khóa cấu hình');
    const nowIso = new Date().toISOString();
    const [created] = await trx('vote_categories').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      title: parsed.title,
      description: parsed.description,
      sort_order: parsed.sortOrder,
      vote_type: parsed.voteType,
      min_selections: parsed.minSelections,
      max_selections: parsed.maxSelections,
      rank_count: parsed.rankCount,
      rank_weights: parsed.rankWeights ? JSON.stringify(parsed.rankWeights) : null,
      is_required: parsed.isRequired,
      display_mode: parsed.displayMode,
      created_at: nowIso,
      updated_at: nowIso,
    }).returning(['id']);
    await bumpCampaignRevision(trx, tenantIdValue, campaignId, true);
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'CATEGORY_ADD',
      targetType: 'vote_category',
      targetId: Number(created?.id),
      metadata: parsed,
    });
    return normalizeCategory(await trx('vote_categories').where({ id: Number(created?.id) }).first());
  });
}

export async function updateVoteCategory(ctx: any, userId: number, campaignIdValue: unknown, categoryIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const categoryId = positiveInt(categoryIdValue, 'categoryId');
  const data = payload(body);
  const parsed = parseCategoryInput(data, 0);
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    const before = await trx('vote_categories').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: categoryId, is_deleted: false }).first();
    if (!before) throw new VoteCampaignError(404, 'Không tìm thấy hạng mục');
    if (campaign.core_config_locked_at) {
      const changeRule = parsed.voteType !== before.vote_type
        || Number(parsed.minSelections || 0) !== Number(before.min_selections || 0)
        || Number(parsed.maxSelections || 0) !== Number(before.max_selections || 0)
        || Number(parsed.rankCount || 0) !== Number(before.rank_count || 0)
        || JSON.stringify(parsed.rankWeights || null) !== JSON.stringify(before.rank_weights || null)
        || Boolean(parsed.isRequired) !== Boolean(before.is_required);
      if (changeRule) throw new VoteCampaignError(409, 'Rule hạng mục đã bị khóa sau phiếu đầu tiên');
    }
    const nowIso = new Date().toISOString();
    const isDisplayModeOnlyChange = parsed.title === String(before.title || '')
      && String(parsed.description || '') === String(before.description || '')
      && Number(parsed.sortOrder || 0) === Number(before.sort_order || 0)
      && parsed.voteType === String(before.vote_type || '')
      && Number(parsed.minSelections || 0) === Number(before.min_selections || 0)
      && Number(parsed.maxSelections || 0) === Number(before.max_selections || 0)
      && Number(parsed.rankCount || 0) === Number(before.rank_count || 0)
      && JSON.stringify(parsed.rankWeights || null) === JSON.stringify(parseJsonSafely(before.rank_weights) || null)
      && Boolean(parsed.isRequired) === Boolean(before.is_required)
      && parsed.displayMode !== parseDisplayMode(before.display_mode || 'TEXT_LIST');

    await trx('vote_categories').where({ id: categoryId }).update({
      title: parsed.title,
      description: parsed.description,
      sort_order: parsed.sortOrder,
      vote_type: parsed.voteType,
      min_selections: parsed.minSelections,
      max_selections: parsed.maxSelections,
      rank_count: parsed.rankCount,
      rank_weights: parsed.rankWeights ? JSON.stringify(parsed.rankWeights) : null,
      is_required: parsed.isRequired,
      display_mode: parsed.displayMode,
      updated_at: nowIso,
    });
    await bumpCampaignRevision(trx, tenantIdValue, campaignId, !isDisplayModeOnlyChange);
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'CATEGORY_UPDATE',
      targetType: 'vote_category',
      targetId: categoryId,
      beforeData: before,
      afterData: parsed,
    });
    return normalizeCategory(await trx('vote_categories').where({ id: categoryId }).first());
  });
}

export async function deleteVoteCategory(ctx: any, userId: number, campaignIdValue: unknown, categoryIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const categoryId = positiveInt(categoryIdValue, 'categoryId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    if (campaign.core_config_locked_at) throw new VoteCampaignError(409, 'Không thể xóa hạng mục sau khi đã khóa cấu hình');
    const before = await trx('vote_categories').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: categoryId, is_deleted: false }).first();
    if (!before) throw new VoteCampaignError(404, 'Không tìm thấy hạng mục');
    await trx('vote_options').where({ tenant_id: tenantIdValue, campaign_id: campaignId, category_id: categoryId, is_deleted: false }).update({
      is_deleted: true,
      deleted_at: new Date().toISOString(),
      deleted_by: userId,
      updated_at: new Date().toISOString(),
    });
    await trx('vote_categories').where({ id: categoryId }).update({
      is_deleted: true,
      deleted_at: new Date().toISOString(),
      deleted_by: userId,
      updated_at: new Date().toISOString(),
    });
    await bumpCampaignRevision(trx, tenantIdValue, campaignId, true);
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'CATEGORY_SOFT_DELETE',
      targetType: 'vote_category',
      targetId: categoryId,
      beforeData: before,
    });
    return { id: categoryId, softDeleted: true };
  });
}

export async function openVoteCampaign(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    await validateCampaignReadyForOpen(trx, tenantIdValue, campaignId);
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    await trx('vote_campaigns').where({ id: campaignId, tenant_id: tenantIdValue }).update({ campaign_status: 'OPEN', updated_at: new Date().toISOString() });
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'CAMPAIGN_OPEN',
      targetType: 'vote_campaign',
      targetId: campaignId,
    });
    return normalizeCampaign(await trx('vote_campaigns').where({ id: campaignId }).first());
  });
}

export async function closeVoteCampaign(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  await closeCampaign({ tenantId: tenantIdValue, campaignId, actorUserId: userId });
  const row = await strapi.db.connection('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId }).first();
  return row ? normalizeCampaign(row) : null;
}

export async function addVoteOption(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const data = payload(body);
  const title = text(data.title);
  if (!title) throw new VoteCampaignError(400, 'Tên đối tượng là bắt buộc');
  const categoryId = positiveInt(data.categoryId, 'categoryId');
  const imageAssetId = await validateVoteImageAsset(tenantIdValue, data.imageAssetId);
  return strapi.db.connection.transaction(async (trx: any) => {
    await ensureCampaignManager(trx, tenantIdValue, campaignId, userId);
    const category = await trx('vote_categories').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: categoryId, is_deleted: false }).first();
    if (!category) throw new VoteCampaignError(404, 'Không tìm thấy hạng mục');
    const nowIso = new Date().toISOString();
    const [row] = await trx('vote_options').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      category_id: categoryId,
      code: text(data.code) || null,
      title,
      description: text(data.description) || null,
      display_order: Number.isInteger(Number(data.displayOrder)) ? Number(data.displayOrder) : 0,
      image_asset_id: imageAssetId,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    }).returning(['id']);
    await bumpCampaignRevision(trx, tenantIdValue, campaignId, true);
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'OPTION_ADD',
      targetType: 'vote_option',
      targetId: String(row.id),
      metadata: { title, categoryId },
    });
    return normalizeOption(await trx('vote_options').where({ id: Number(row.id) }).first());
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
    const nextCategoryId = data.categoryId === undefined ? Number(before.category_id) : positiveInt(data.categoryId, 'categoryId');
    const category = await trx('vote_categories').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: nextCategoryId, is_deleted: false }).first();
    if (!category) throw new VoteCampaignError(404, 'Hạng mục không hợp lệ');
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    if (campaign.core_config_locked_at && nextCategoryId !== Number(before.category_id)) {
      throw new VoteCampaignError(409, 'Không thể chuyển đối tượng sang hạng mục khác sau khi khóa cấu hình');
    }
    await trx('vote_options').where({ id: optionId }).update({
      category_id: nextCategoryId,
      title: text(data.title) || before.title,
      description: text(data.description) || null,
      display_order: Number.isInteger(Number(data.displayOrder)) ? Number(data.displayOrder) : before.display_order,
      image_asset_id: imageAssetId === undefined ? before.image_asset_id : imageAssetId,
      updated_at: new Date().toISOString(),
    });
    await bumpCampaignRevision(trx, tenantIdValue, campaignId, true);
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'OPTION_UPDATE',
      targetType: 'vote_option',
      targetId: optionId,
      beforeData: before,
      metadata: { ...data, categoryId: nextCategoryId },
    });
    return normalizeOption(await trx('vote_options').where({ id: optionId }).first());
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
    await bumpCampaignRevision(trx, tenantIdValue, campaignId, true);
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'OPTION_SOFT_DELETE',
      targetType: 'vote_option',
      targetId: optionId,
      metadata: { referencedBallotItems: Number(ballotRefs?.count || 0) },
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
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'PARTICIPANT_ADD',
      targetType: 'vote_participant',
      targetId: String(row.id),
      metadata: { participantUserId },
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
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'PARTICIPANT_REMOVE',
      targetType: 'vote_participant',
      targetId: participantId,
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
    if (String(campaign.campaign_status || '') === 'DRAFT') throw new VoteCampaignError(404, 'Chiến dịch chưa được mở cho người tham gia');
    await assertParticipantEligibility(trx, {
      tenantId: tenantIdValue,
      campaignId,
      voterId: userId,
      participantScopeMode: String(campaign.participant_scope_mode || 'ALL_TENANT') as 'ALL_TENANT' | 'ASSIGNED',
    });
    const validity = await trx('vote_ballot_validities').where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId }).first();
    const retryGrant = await trx('vote_retry_grants')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, user_id: userId, grant_status: 'GRANTED' })
      .orderBy('granted_at', 'desc')
      .first();
    return {
      campaign: normalizeCampaign(campaign),
      presentationConfig: await loadPresentationConfig(tenantIdValue, campaignId, trx),
      categories: await loadCampaignStructure(trx, tenantIdValue, campaignId),
      ownBallotSubmitted: Boolean(validity?.valid_ballot_id),
      retryGrantId: retryGrant ? Number(retryGrant.id) : null,
    };
  });
}

export async function getVoteOwnDraft(ctx: any, userId: number, campaignIdValue: unknown) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  return strapi.db.connection.transaction(async (trx: any) => {
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    if (String(campaign.campaign_status || '') === 'DRAFT') throw new VoteCampaignError(404, 'Chiến dịch chưa được mở cho người tham gia');
    await assertParticipantEligibility(trx, {
      tenantId: tenantIdValue,
      campaignId,
      voterId: userId,
      participantScopeMode: String(campaign.participant_scope_mode || 'ALL_TENANT') as 'ALL_TENANT' | 'ASSIGNED',
    });
    const draft = await trx('vote_ballot_drafts')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .first();
    if (!draft) {
      return {
        exists: false,
        draftRevision: 0,
        configRevision: Number(campaign.config_revision || 1),
        updatedAt: null,
        categories: [],
      };
    }
    const selectionMap = parseDraftSelections(draft.selections_json);
    const categories = Object.entries(selectionMap).map(([categoryId, selections]) => ({
      categoryId: Number(categoryId),
      selections: selections.map((selection) => ({ optionId: selection.optionId, rank: selection.rank })),
    }));
    return {
      exists: true,
      draftRevision: Number(draft.draft_revision || 0),
      configRevision: Number(draft.config_revision || 0),
      updatedAt: draft.updated_at,
      categories,
      staleConfig: Number(draft.config_revision || 0) !== Number(campaign.config_revision || 1),
    };
  });
}

export async function saveVoteOwnDraft(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const data = payload(body);
  const expectedRevision = Number(data.expectedRevision || 0);
  const configRevision = Number(data.configRevision || 0);
  const categories = Array.isArray(data.categories) ? data.categories : [];

  return strapi.db.connection.transaction(async (trx: any) => {
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    if (String(campaign.campaign_status || '') === 'DRAFT') throw new VoteCampaignError(409, 'Chiến dịch chưa mở');
    const now = new Date();
    assertCampaignOpenForSubmit(campaign, now);
    await assertParticipantEligibility(trx, {
      tenantId: tenantIdValue,
      campaignId,
      voterId: userId,
      participantScopeMode: String(campaign.participant_scope_mode || 'ALL_TENANT') as 'ALL_TENANT' | 'ASSIGNED',
    });
    const validity = await trx('vote_ballot_validities')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .forUpdate()
      .first();
    if (validity?.valid_ballot_id) {
      throw new VoteCampaignError(409, 'Bạn đã có phiếu hợp lệ hiện hành');
    }
    if (validity?.has_historical_ballot) {
      const retryGrant = await trx('vote_retry_grants')
        .where({ tenant_id: tenantIdValue, campaign_id: campaignId, user_id: userId, grant_status: 'GRANTED' })
        .orderBy('granted_at', 'desc')
        .forUpdate()
        .first();
      if (!retryGrant) {
        throw new VoteCampaignError(409, 'Cần retry grant để lưu bản nháp bình chọn lại');
      }
    }

    const structure = await loadCampaignStructure(trx, tenantIdValue, campaignId);
    const selectionMap = parseDraftSelections({ categories });
    validateDraftPayloadAgainstScope(structure, selectionMap);

    const existing = await trx('vote_ballot_drafts')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .forUpdate()
      .first();
    if (existing && Number(existing.draft_revision || 0) !== expectedRevision) {
      throw new VoteCampaignError(409, 'Bản nháp đã thay đổi ở phiên khác, vui lòng tải lại');
    }
    if (!existing && expectedRevision !== 0) {
      throw new VoteCampaignError(409, 'Không tìm thấy bản nháp ở revision yêu cầu');
    }

    const nowIso = new Date().toISOString();
    const nextRevision = Number(existing?.draft_revision || 0) + 1;
    const snapshot = buildDraftSelectionSnapshot(
      Object.entries(selectionMap).map(([categoryId, selections]) => ({ categoryId: Number(categoryId), selections })),
    );
    if (existing) {
      await trx('vote_ballot_drafts').where({ id: Number(existing.id) }).update({
        draft_revision: nextRevision,
        config_revision: configRevision || Number(campaign.config_revision || 1),
        selections_json: JSON.stringify(snapshot),
        updated_at: nowIso,
      });
    } else {
      await trx('vote_ballot_drafts').insert({
        tenant_id: tenantIdValue,
        campaign_id: campaignId,
        voter_id: userId,
        draft_revision: nextRevision,
        config_revision: configRevision || Number(campaign.config_revision || 1),
        selections_json: JSON.stringify(snapshot),
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
    return {
      draftRevision: nextRevision,
      configRevision: configRevision || Number(campaign.config_revision || 1),
      updatedAt: nowIso,
      categories: snapshot.categories,
    };
  });
}

export async function submitVote(ctx: any, userId: number, campaignIdValue: unknown, body: any) {
  const tenantIdValue = tenantId(ctx);
  const campaignId = positiveInt(campaignIdValue, 'campaignId');
  const data = payload(body);
  const draftRevision = positiveInt(data.draftRevision, 'draftRevision');
  const configRevision = positiveInt(data.configRevision, 'configRevision');
  const retryGrantId = data.retryGrantId === null || data.retryGrantId === undefined || data.retryGrantId === '' ? null : Number(data.retryGrantId);

  return strapi.db.connection.transaction(async (trx: any) => {
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).forUpdate().first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    assertCampaignOpenForSubmit(campaign, new Date());
    await assertParticipantEligibility(trx, {
      tenantId: tenantIdValue,
      campaignId,
      voterId: userId,
      participantScopeMode: String(campaign.participant_scope_mode || 'ALL_TENANT') as 'ALL_TENANT' | 'ASSIGNED',
    });

    const validity = await upsertAndLockValidityRow(trx, tenantIdValue, campaignId, userId);
    if (validity.valid_ballot_id) throw new VoteCampaignError(409, 'Bạn đã có phiếu hợp lệ hiện hành');

    const draft = await trx('vote_ballot_drafts')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .forUpdate()
      .first();
    if (!draft) throw new VoteCampaignError(409, 'Không tìm thấy bản nháp để nộp');
    if (Number(draft.draft_revision || 0) !== draftRevision) {
      throw new VoteCampaignError(409, 'Bản nháp đã thay đổi, vui lòng tải lại');
    }
    if (Number(campaign.config_revision || 1) !== configRevision || Number(draft.config_revision || 0) !== configRevision) {
      throw new VoteCampaignError(409, 'Cấu hình chiến dịch đã thay đổi, vui lòng rà soát lại bản nháp');
    }

    const structure = await loadCampaignStructure(trx, tenantIdValue, campaignId);
    const selectionMap = parseDraftSelections(draft.selections_json);
    validateDraftPayloadAgainstScope(structure, selectionMap);
    const normalizedCampaign = normalizeCampaign(campaign);
    const items = validateSelectionsForSubmit(normalizedCampaign, structure, selectionMap);

    let lockedGrant: any = null;
    if (retryGrantId) {
      lockedGrant = await trx('vote_retry_grants')
        .where({
          id: retryGrantId,
          tenant_id: tenantIdValue,
          campaign_id: campaignId,
          user_id: userId,
          grant_status: 'GRANTED',
        })
        .forUpdate()
        .first();
      if (!lockedGrant) throw new VoteCampaignError(409, 'Retry grant không hợp lệ');
    } else if (validity.has_historical_ballot) {
      throw new VoteCampaignError(409, 'Cần retry grant để nộp lại');
    }

    const submittedAt = new Date().toISOString();
    const [ballot] = await trx('vote_ballots').insert({
      tenant_id: tenantIdValue,
      campaign_id: campaignId,
      voter_id: userId,
      invalidation_status: 'ACTIVE',
      submitted_at: submittedAt,
      source_retry_grant_id: lockedGrant ? Number(lockedGrant.id) : null,
      request_idempotency_key: text(data.requestIdempotencyKey) || null,
      created_at: submittedAt,
      updated_at: submittedAt,
    }).returning(['id']);
    const ballotId = Number(ballot?.id || 0);
    if (!ballotId) throw new VoteCampaignError(500, 'Không tạo được phiếu');

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index] as any;
      await trx('vote_ballot_items').insert({
        tenant_id: tenantIdValue,
        campaign_id: campaignId,
        ballot_id: ballotId,
        category_id: item.categoryId,
        option_id: item.optionId,
        rank_position: item.rankPosition,
        score_applied: item.scoreApplied,
        selection_order: item.selectionOrder,
        created_at: submittedAt,
        updated_at: submittedAt,
      });
    }

    await trx('vote_ballot_validities').where({ id: Number(validity.id) }).update({
      valid_ballot_id: ballotId,
      has_historical_ballot: true,
      revision: Number(validity.revision || 0) + 1,
      updated_at: submittedAt,
    });

    if (!campaign.core_config_locked_at) {
      await trx('vote_campaigns')
        .where({ id: campaignId, tenant_id: tenantIdValue })
        .update({
          core_config_locked_at: submittedAt,
          revision: Number(campaign.revision || 0) + 1,
          updated_at: submittedAt,
        });
    }

    if (lockedGrant) {
      await trx('vote_retry_grants')
        .where({ id: Number(lockedGrant.id) })
        .update({
          grant_status: 'CONSUMED',
          consumed_by_ballot_id: ballotId,
          consumed_at: submittedAt,
          updated_at: submittedAt,
          consume_tx_id: `tx-${campaignId}-${userId}-${ballotId}`,
        });
    }

    await trx('vote_ballot_drafts')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .delete();

    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'BALLOT_SUBMIT',
      targetType: 'vote_ballot',
      targetId: ballotId,
      metadata: { itemCount: items.length, retryGrantConsumed: lockedGrant ? Number(lockedGrant.id) : null, draftRevision },
    });

    return {
      ballotId,
      consumedRetryGrantId: lockedGrant ? Number(lockedGrant.id) : null,
      submittedAt,
    };
  });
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
    if (!users.some((item) => item.id === targetUserId)) throw new VoteCampaignError(400, 'Người dùng không có membership active trong tenant');
    let existing = await trx('vote_managers').where({ tenant_id: tenantIdValue, campaign_id: campaignId, user_id: targetUserId }).first();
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
        tenant_id: tenantIdValue,
        campaign_id: campaignId,
        user_id: targetUserId,
        role: 'CO_MANAGER',
        assignment_status: 'ACTIVE',
        assigned_by: userId,
        assigned_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).returning(['id']);
      existing = { id: Number(created?.id) };
    }
    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'CO_MANAGER_ASSIGN',
      targetType: 'vote_manager',
      targetId: String(existing.id),
      metadata: { targetUserId },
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
    .select(['b.id', 'b.voter_id', 'b.invalidation_status', 'b.submitted_at', 'b.invalidated_at', 'b.invalidation_reason', 'b.source_retry_grant_id', 'u.full_name', 'u.username', 'u.email'])
    .orderBy('b.submitted_at', 'desc');
  const ballotIds = rows.map((item: any) => Number(item.id));
  const items = ballotIds.length
    ? await trx('vote_ballot_items as bi')
        .innerJoin('vote_categories as c', 'c.id', 'bi.category_id')
        .innerJoin('vote_options as o', 'o.id', 'bi.option_id')
        .whereIn('bi.ballot_id', ballotIds)
        .select(['bi.ballot_id', 'bi.category_id', 'bi.option_id', 'bi.rank_position', 'bi.score_applied', 'c.title as category_title', 'o.title as option_title'])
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
        categoryId: Number(row.category_id),
        categoryTitle: row.category_title,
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
  const ballot = await strapi.db.connection('vote_ballots').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: ballotId }).first();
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
  const grant = await strapi.db.connection('vote_retry_grants').where({ tenant_id: tenantIdValue, campaign_id: campaignId, id: grantId }).first();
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

  const categories = await loadCampaignStructure(trx, tenantIdValue, campaignId);
  const validRows = await trx('vote_ballot_validities as v')
    .innerJoin('vote_ballots as b', function join(this: any) {
      this.on('b.id', 'v.valid_ballot_id').andOn('b.campaign_id', 'v.campaign_id');
    })
    .where({ 'v.tenant_id': tenantIdValue, 'v.campaign_id': campaignId })
    .whereNotNull('v.valid_ballot_id')
    .select(['b.id', 'b.voter_id']);
  const ballotCount = validRows.length;
  const ballotIds = validRows.map((row: any) => Number(row.id));

  const items = ballotIds.length
    ? await trx('vote_ballot_items as bi')
        .innerJoin('vote_options as o', 'o.id', 'bi.option_id')
        .whereIn('bi.ballot_id', ballotIds)
        .where({ 'o.is_deleted': false })
        .select(['bi.ballot_id', 'bi.category_id', 'bi.option_id', 'bi.score_applied', 'o.title as option_title', 'o.image_asset_id'])
    : [];

  const resultByCategory = categories.map((category: any) => {
    const categoryItems = items.filter((item: any) => Number(item.category_id) === Number(category.id));
    const totals = new Map<number, { votes: number; score: number; title: string; imageAssetId: number | null }>();
    categoryItems.forEach((item: any) => {
      const optionId = Number(item.option_id);
      if (!totals.has(optionId)) {
        totals.set(optionId, {
          votes: 0,
          score: 0,
          title: item.option_title,
          imageAssetId: item.image_asset_id ? Number(item.image_asset_id) : null,
        });
      }
      const current = totals.get(optionId)!;
      current.votes += 1;
      current.score += Number(item.score_applied || 0);
    });
    const respondentCount = new Set(categoryItems.map((item: any) => Number(item.ballot_id))).size;
    const rows = category.options
      .filter((option: any) => totals.has(Number(option.id)))
      .map((option: any) => {
        const metric = totals.get(Number(option.id))!;
        return {
          optionId: Number(option.id),
          title: option.title,
          description: option.description,
          imageAssetId: metric.imageAssetId,
          imageUrl: metric.imageAssetId ? `/api/storage/files/${metric.imageAssetId}/download` : null,
          votes: metric.votes,
          score: metric.score,
          percentage: respondentCount > 0 ? Number((metric.votes / respondentCount * 100).toFixed(1)) : 0,
          rank: 0,
        };
      });
    const metricField = category.voteType === 'RANKED' ? 'score' : 'votes';
    rows.sort((left: any, right: any) => Number(right[metricField]) - Number(left[metricField]) || left.optionId - right.optionId);
    let rank = 0;
    let previous: number | null = null;
    rows.forEach((row: any, index: number) => {
      const value = Number(row[metricField]);
      if (previous === null || value !== previous) rank = index + 1;
      row.rank = rank;
      previous = value;
    });
    return {
      categoryId: Number(category.id),
      categoryTitle: category.title,
      voteType: category.voteType,
      respondentCount,
      rows,
    };
  });

  return { campaign: normalizeCampaign(campaign), ballotCount, categories: resultByCategory };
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
    const campaign = await trx('vote_campaigns').where({ tenant_id: tenantIdValue, id: campaignId, is_deleted: false }).first();
    if (!campaign) throw new VoteCampaignError(404, 'Không tìm thấy chiến dịch');
    if (String(campaign.campaign_status || '') === 'DRAFT') throw new VoteCampaignError(404, 'Chiến dịch chưa được mở cho người tham gia');
    await assertParticipantEligibility(trx, {
      tenantId: tenantIdValue,
      campaignId,
      voterId: userId,
      participantScopeMode: String(campaign.participant_scope_mode || 'ALL_TENANT') as 'ALL_TENANT' | 'ASSIGNED',
    });

    const categories = await loadCampaignStructure(trx, tenantIdValue, campaignId);
    const ownValidity = await trx('vote_ballot_validities').where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId }).first();
    const ownBallot = await trx('vote_ballots')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .orderBy('submitted_at', 'desc')
      .first();
    const draft = await trx('vote_ballot_drafts')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, voter_id: userId })
      .first();
    let ownItems: any[] = [];
    if (ownBallot) {
      ownItems = await trx('vote_ballot_items as bi')
        .innerJoin('vote_categories as c', 'c.id', 'bi.category_id')
        .innerJoin('vote_options as o', 'o.id', 'bi.option_id')
        .where({ 'bi.tenant_id': tenantIdValue, 'bi.campaign_id': campaignId, 'bi.ballot_id': Number(ownBallot.id) })
        .select(['bi.category_id', 'bi.option_id', 'bi.rank_position', 'bi.score_applied', 'c.title as category_title', 'o.title as option_title', 'o.description as option_description', 'o.image_asset_id']);
    }
    const retryGrant = await trx('vote_retry_grants')
      .where({ tenant_id: tenantIdValue, campaign_id: campaignId, user_id: userId, grant_status: 'GRANTED' })
      .orderBy('granted_at', 'desc')
      .first();
    const now = new Date((await trx.raw('select clock_timestamp() as now'))?.rows?.[0]?.now || new Date().toISOString());
    const canAcceptBallot = String(campaign.campaign_status || '') === 'OPEN'
      && (!campaign.start_at || new Date(campaign.start_at).getTime() <= now.getTime())
      && (!campaign.end_at || new Date(campaign.end_at).getTime() >= now.getTime());
    const hasValidBallot = Boolean(ownValidity?.valid_ballot_id);
    const canRetry = Boolean(
      !hasValidBallot
      && ownValidity?.has_historical_ballot
      && ownBallot?.invalidation_status === 'INVALIDATED'
      && retryGrant
      && canAcceptBallot,
    );
    const canSubmit = Boolean(!hasValidBallot && (!ownValidity?.has_historical_ballot || canRetry) && canAcceptBallot);
    const aggregate = campaign.result_published ? await calculateVoteResults(trx, tenantIdValue, campaignId) : null;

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
            .innerJoin('vote_categories as c', 'c.id', 'bi.category_id')
            .innerJoin('vote_options as o', 'o.id', 'bi.option_id')
            .whereIn('bi.ballot_id', validRows.map((row: any) => Number(row.id)))
            .select(['bi.ballot_id', 'bi.category_id', 'bi.option_id', 'bi.rank_position', 'bi.score_applied', 'c.title as category_title', 'o.title as option_title'])
        : [];
      publishedBallots = validRows.map((row: any) => ({
        id: Number(row.id),
        voter: { id: Number(row.voter_id), fullName: row.full_name, username: row.username, email: row.email },
        submittedAt: row.submitted_at,
        items: allItems.filter((item: any) => Number(item.ballot_id) === Number(row.id)).map((item: any) => ({
          categoryId: Number(item.category_id),
          categoryTitle: item.category_title,
          optionId: Number(item.option_id),
          optionTitle: item.option_title,
          rankPosition: item.rank_position,
          score: Number(item.score_applied || 0),
        })),
      }));
    }

    return {
      campaign: normalizeCampaign(campaign),
      presentationConfig: await loadPresentationConfig(tenantIdValue, campaignId, trx),
      categories,
      ownBallot: ownBallot ? {
        id: Number(ownBallot.id),
        submittedAt: ownBallot.submitted_at,
        status: ownBallot.invalidation_status,
        invalidatedAt: ownBallot.invalidated_at,
        invalidationReason: ownBallot.invalidation_reason,
        items: ownItems.map((item: any) => ({
          categoryId: Number(item.category_id),
          categoryTitle: item.category_title,
          optionId: Number(item.option_id),
          optionTitle: item.option_title,
          optionDescription: item.option_description || '',
          imageAssetId: item.image_asset_id ? Number(item.image_asset_id) : null,
          imageUrl: item.image_asset_id ? `/api/storage/files/${item.image_asset_id}/download` : null,
          rankPosition: item.rank_position,
          score: Number(item.score_applied || 0),
        })),
      } : null,
      draft: draft ? {
        draftRevision: Number(draft.draft_revision || 0),
        configRevision: Number(draft.config_revision || 0),
        updatedAt: draft.updated_at,
        categories: buildDraftSelectionSnapshot(
          Object.entries(parseDraftSelections(draft.selections_json)).map(([categoryId, selections]) => ({ categoryId: Number(categoryId), selections })),
        ).categories,
        staleConfig: Number(draft.config_revision || 0) !== Number(campaign.config_revision || 1),
      } : null,
      personal: {
        status: hasValidBallot
          ? 'VALID_BALLOT'
          : canRetry
            ? 'RETRY_AVAILABLE'
            : ownBallot?.invalidation_status === 'INVALIDATED'
              ? 'INVALIDATED_NO_GRANT'
              : draft
                ? 'DRAFT_IN_PROGRESS'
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
    const aggregateRows = results.categories.flatMap((category: any) => category.rows.map((row: any) => ({
      'Hang muc': category.categoryTitle,
      Hang: row.rank,
      'Doi tuong': row.title,
      'Nguoi da tra loi hang muc': category.respondentCount,
      'Luot chon': row.votes,
      Diem: row.score,
      'Ty le (%)': row.percentage,
    })));
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(aggregateRows), 'Ket qua');

    const detailRows = ballots.ballots.flatMap((ballot: any) => ballot.items.map((item: any) => ({
      'Phieu ID': ballot.id,
      'Nguoi binh chon': ballot.voter.fullName || ballot.voter.username || ballot.voter.email,
      Email: ballot.voter.email || '',
      'Trang thai': ballot.invalidationStatus,
      'Thoi diem': ballot.submittedAt,
      'Hang muc': item.categoryTitle,
      'Lua chon': item.optionTitle,
      'Thu hang': item.rankPosition || '',
      Diem: item.score,
    })));
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(detailRows), 'Phieu chi tiet');

    await insertAuditLog(trx, {
      tenantId: tenantIdValue,
      campaignId,
      actorUserId: userId,
      actionType: 'RESULT_EXPORT',
      targetType: 'vote_campaign',
      targetId: campaignId,
      metadata: { ballotCount: ballots.ballots.length },
    });

    return {
      fileName: `vote-campaign-${campaignId}.xlsx`,
      buffer: XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer,
    };
  });
}

