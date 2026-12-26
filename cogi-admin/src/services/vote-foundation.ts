type VoteType = 'SINGLE' | 'MULTIPLE' | 'RANKED';
type CampaignStatus = 'DRAFT' | 'OPEN' | 'CLOSED';
type ParticipantScopeMode = 'ALL_TENANT' | 'ASSIGNED';
type RetryGrantStatus = 'GRANTED' | 'CONSUMED' | 'REVOKED';

type SubmitSelection = {
  optionId: number;
  rankPosition?: number | null;
};

type SubmitBallotInput = {
  tenantId: number;
  campaignId: number;
  voterId: number;
  selections: SubmitSelection[];
  retryGrantId?: number | null;
  requestIdempotencyKey?: string | null;
  testHooks?: {
    waitMsAfterCampaignLock?: number;
    waitMsAfterValidityLock?: number;
    waitMsAfterGrantLock?: number;
    throwAfterBallotInsert?: boolean;
    throwAfterCoreConfigLock?: boolean;
  };
};

type InvalidateBallotInput = {
  tenantId: number;
  campaignId: number;
  voterId: number;
  ballotId: number;
  actorUserId: number;
  reason: string;
};

type GrantRetryInput = {
  tenantId: number;
  campaignId: number;
  voterId: number;
  actorUserId: number;
  reason: string;
};

type RevokeRetryInput = {
  tenantId: number;
  campaignId: number;
  voterId: number;
  grantId: number;
  actorUserId: number;
  reason?: string | null;
};

type AuthorizeManageInput = {
  tenantId: number;
  campaignId: number;
  userId: number;
  requireCreator?: boolean;
  trx?: any;
};

class VoteFoundationError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function assertPositiveInt(value: unknown, fieldName: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new VoteFoundationError(400, 'VOTE_INVALID_ARGUMENT', `${fieldName} must be a positive integer`);
  }
  return parsed;
}

function trimText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function ensureArray<T>(value: unknown, errorCode: string, message: string): T[] {
  if (!Array.isArray(value)) {
    throw new VoteFoundationError(400, errorCode, message);
  }
  return value as T[];
}

async function sleep(ms?: number) {
  if (!ms || ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function assertTestHooksAllowed(testHooks: unknown) {
  if (!testHooks) return;
  if (String(process.env.NODE_ENV || '').toLowerCase() !== 'test') {
    throw new VoteFoundationError(500, 'VOTE_TEST_HOOK_DISABLED', 'Test hooks are disabled outside test environment');
  }
  if (String(process.env.COGI_VOTE_TEST_DATABASE || '') !== '1') {
    throw new VoteFoundationError(500, 'VOTE_TEST_HOOK_DISABLED', 'Test hooks require isolated Vote test database');
  }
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
    reason: trimText(input.reason) || null,
    before_data: input.beforeData ? JSON.stringify(input.beforeData) : null,
    after_data: input.afterData ? JSON.stringify(input.afterData) : null,
    metadata: input.metadata ? JSON.stringify(input.metadata) : null,
    occurred_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
}

async function loadCampaignForUpdate(trx: any, tenantId: number, campaignId: number) {
  const campaign = await trx('vote_campaigns')
    .where({
      tenant_id: tenantId,
      id: campaignId,
      is_deleted: false,
    })
    .forUpdate()
    .first();

  if (!campaign) {
    throw new VoteFoundationError(404, 'VOTE_CAMPAIGN_NOT_FOUND', 'Vote campaign not found in tenant scope');
  }

  return campaign;
}

function assertCampaignOpenForSubmit(campaign: any, now: Date) {
  const status = String(campaign?.campaign_status || '') as CampaignStatus;
  if (status !== 'OPEN') {
    throw new VoteFoundationError(409, 'VOTE_CAMPAIGN_CLOSED', 'Campaign is not open for ballot submission');
  }

  if (campaign?.start_at) {
    const startAt = new Date(campaign.start_at);
    if (!Number.isNaN(startAt.getTime()) && now.getTime() < startAt.getTime()) {
      throw new VoteFoundationError(409, 'VOTE_CAMPAIGN_NOT_STARTED', 'Campaign has not started yet');
    }
  }

  if (campaign?.end_at) {
    const endAt = new Date(campaign.end_at);
    if (!Number.isNaN(endAt.getTime()) && now.getTime() > endAt.getTime()) {
      throw new VoteFoundationError(409, 'VOTE_CAMPAIGN_EXPIRED', 'Campaign voting time has expired');
    }
  }
}

function normalizeScoreConfig(campaign: any): Record<number, number> {
  const raw = campaign?.rank_score_config;
  if (!raw) return {};
  let config: unknown;
  try {
    config = raw;
    let attempts = 0;
    while (typeof config === 'string' && attempts < 2) {
      config = JSON.parse(config);
      attempts += 1;
    }
  } catch {
    return {};
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) return {};
  const result: Record<number, number> = {};
  for (const [key, value] of Object.entries(config as Record<string, unknown>)) {
    const rank = Number(key);
    const score = typeof value === 'number' ? value : null;
    if (Number.isInteger(rank) && rank > 0 && typeof score === 'number' && Number.isFinite(score) && score >= 0) {
      result[rank] = score;
    }
  }
  return result;
}

function computeSelectionScore(voteType: VoteType, rankPosition: number | null, scoreConfig: Record<number, number>): number {
  if (voteType !== 'RANKED') return 1;
  if (!rankPosition || rankPosition <= 0) {
    throw new VoteFoundationError(400, 'VOTE_INVALID_RANK', 'rankPosition is required for ranked voting');
  }

  const configured = scoreConfig[rankPosition];
  if (!Number.isFinite(configured) || configured < 0) {
    throw new VoteFoundationError(500, 'VOTE_RANK_SCORE_CONFIG_INVALID', 'Ranked score configuration is missing or invalid');
  }
  return configured;
}

async function assertActiveTenantMembership(trx: any, tenantId: number, userId: number) {
  const membership = await trx('user_tenants as ut')
    .innerJoin('user_tenants_user_lnk as utu', 'utu.user_tenant_id', 'ut.id')
    .innerJoin('user_tenants_tenant_lnk as utt', 'utt.user_tenant_id', 'ut.id')
    .where('utt.tenant_id', tenantId)
    .andWhere('utu.user_id', userId)
    .andWhere('ut.user_tenant_status', 'active')
    .forUpdate()
    .first();

  if (!membership) {
    throw new VoteFoundationError(403, 'VOTE_TENANT_MEMBERSHIP_REQUIRED', 'User is not an active tenant member');
  }

  return membership;
}

async function assertManagerAccess(input: AuthorizeManageInput) {
  const tenantId = assertPositiveInt(input.tenantId, 'tenantId');
  const campaignId = assertPositiveInt(input.campaignId, 'campaignId');
  const userId = assertPositiveInt(input.userId, 'userId');
  const repository = input.trx || strapi.db.connection;

  await assertActiveTenantMembership(repository, tenantId, userId);

  const managerRow = await repository('vote_managers')
    .where({
      tenant_id: tenantId,
      campaign_id: campaignId,
      user_id: userId,
      assignment_status: 'ACTIVE',
    })
    .first();

  if (!managerRow) {
    throw new VoteFoundationError(403, 'VOTE_MANAGER_SCOPE_REQUIRED', 'User is not an active manager in campaign scope');
  }

  if (input.requireCreator && String(managerRow.role || '') !== 'CREATOR') {
    throw new VoteFoundationError(403, 'VOTE_CREATOR_SCOPE_REQUIRED', 'Only campaign creator can perform this action');
  }

  return managerRow;
}

async function assertParticipantEligibility(trx: any, input: {
  tenantId: number;
  campaignId: number;
  voterId: number;
  participantScopeMode: ParticipantScopeMode;
}) {
  await assertActiveTenantMembership(trx, input.tenantId, input.voterId);

  if (input.participantScopeMode === 'ASSIGNED') {
    const participant = await trx('vote_participants')
      .where({
        tenant_id: input.tenantId,
        campaign_id: input.campaignId,
        user_id: input.voterId,
        participant_status: 'ACTIVE',
      })
      .forUpdate()
      .first();

    if (!participant) {
      throw new VoteFoundationError(403, 'VOTE_PARTICIPANT_NOT_ASSIGNED', 'User is not assigned to this campaign');
    }
    return { mode: 'ASSIGNED', source: 'vote_participants', participantId: Number(participant.id) };
  }

  return { mode: 'ALL_TENANT', source: 'user_tenants', participantId: null };
}

async function loadAndValidateOptions(trx: any, input: {
  tenantId: number;
  campaignId: number;
  selections: SubmitSelection[];
  voteType: VoteType;
  minSelections: number | null;
  maxSelections: number | null;
  rankCount: number | null;
  rankScoreConfig: unknown;
}) {
  const selections = ensureArray<SubmitSelection>(input.selections, 'VOTE_SELECTIONS_INVALID', 'selections must be an array');
  if (selections.length === 0) {
    throw new VoteFoundationError(400, 'VOTE_SELECTIONS_REQUIRED', 'selections must not be empty');
  }

  const optionIds = selections.map((item, index) => {
    if (!item || typeof item !== 'object') {
      throw new VoteFoundationError(400, 'VOTE_SELECTIONS_INVALID', `selection at index ${index} is invalid`);
    }
    return assertPositiveInt(item.optionId, `selections[${index}].optionId`);
  });

  const uniqueOptionIds = new Set<number>(optionIds);
  if (uniqueOptionIds.size !== optionIds.length) {
    throw new VoteFoundationError(400, 'VOTE_SELECTION_DUPLICATE_OPTION', 'Duplicate option is not allowed in one ballot');
  }

  const options = await trx('vote_options')
    .whereIn('id', optionIds)
    .andWhere({
      tenant_id: input.tenantId,
      campaign_id: input.campaignId,
      is_deleted: false,
    })
    .select(['id', 'tenant_id', 'campaign_id', 'is_deleted']);

  if (options.length !== optionIds.length) {
    throw new VoteFoundationError(400, 'VOTE_SELECTION_OPTION_INVALID', 'One or more selected options are invalid for campaign scope');
  }

  if (input.voteType === 'SINGLE' && selections.length !== 1) {
    throw new VoteFoundationError(400, 'VOTE_SELECTION_COUNT_INVALID', 'Single vote requires exactly one option');
  }

  if (input.voteType === 'MULTIPLE') {
    if (Number.isInteger(input.minSelections) && input.minSelections !== null && selections.length < input.minSelections) {
      throw new VoteFoundationError(400, 'VOTE_SELECTION_COUNT_INVALID', 'Selected options are below minSelections');
    }
    if (Number.isInteger(input.maxSelections) && input.maxSelections !== null && selections.length > input.maxSelections) {
      throw new VoteFoundationError(400, 'VOTE_SELECTION_COUNT_INVALID', 'Selected options exceed maxSelections');
    }
  }

  const normalized = selections.map((item, index) => ({
    optionId: optionIds[index],
    rankPosition: item.rankPosition === null || item.rankPosition === undefined
      ? null
      : assertPositiveInt(item.rankPosition, `selections[${index}].rankPosition`),
  }));

  if (input.voteType !== 'RANKED' && normalized.some((item) => item.rankPosition !== null)) {
    throw new VoteFoundationError(400, 'VOTE_INVALID_RANK', 'rankPosition is only valid for ranked voting');
  }

  if (input.voteType === 'RANKED') {
    const rankCount = assertPositiveInt(input.rankCount, 'rankCount');
    if (normalized.length !== rankCount) {
      throw new VoteFoundationError(400, 'VOTE_SELECTION_COUNT_INVALID', 'Ranked voting requires exact number of ranks');
    }
    const uniqueRanks = new Set<number>();
    for (const item of normalized) {
      if (!item.rankPosition) {
        throw new VoteFoundationError(400, 'VOTE_INVALID_RANK', 'rankPosition is required for ranked selections');
      }
      if (item.rankPosition < 1 || item.rankPosition > rankCount) {
        throw new VoteFoundationError(400, 'VOTE_INVALID_RANK', 'rankPosition is out of configured rank range');
      }
      if (uniqueRanks.has(item.rankPosition)) {
        throw new VoteFoundationError(400, 'VOTE_INVALID_RANK', 'Duplicate rankPosition is not allowed');
      }
      uniqueRanks.add(item.rankPosition);
    }

    const rankScoreConfig = normalizeScoreConfig({ rank_score_config: input.rankScoreConfig });
    for (let rank = 1; rank <= rankCount; rank += 1) {
      if (!Number.isFinite(rankScoreConfig[rank]) || rankScoreConfig[rank] < 0) {
        throw new VoteFoundationError(500, 'VOTE_RANK_SCORE_CONFIG_INVALID', `Rank score for rank ${rank} is missing or invalid`);
      }
    }
  }

  return normalized;
}

async function upsertAndLockValidityRow(trx: any, input: {
  tenantId: number;
  campaignId: number;
  voterId: number;
}) {
  const nowIso = new Date().toISOString();
  await trx.raw(
    `
      insert into vote_ballot_validities (tenant_id, campaign_id, voter_id, valid_ballot_id, has_historical_ballot, revision, created_at, updated_at)
      values (?, ?, ?, null, false, 0, ?, ?)
      on conflict (tenant_id, campaign_id, voter_id) do nothing
    `,
    [input.tenantId, input.campaignId, input.voterId, nowIso, nowIso],
  );

  const validity = await trx('vote_ballot_validities')
    .where({
      tenant_id: input.tenantId,
      campaign_id: input.campaignId,
      voter_id: input.voterId,
    })
    .forUpdate()
    .first();

  if (!validity) {
    throw new VoteFoundationError(500, 'VOTE_VALIDITY_LOCK_FAILED', 'Unable to lock ballot validity row');
  }

  return validity;
}

function requiresRetryGrant(validityRow: any) {
  return Boolean(validityRow?.has_historical_ballot);
}

async function lockRetryGrant(trx: any, input: {
  tenantId: number;
  campaignId: number;
  voterId: number;
  retryGrantId: number;
}) {
  const grant = await trx('vote_retry_grants')
    .where({
      id: input.retryGrantId,
      tenant_id: input.tenantId,
      campaign_id: input.campaignId,
      user_id: input.voterId,
    })
    .forUpdate()
    .first();

  if (!grant) {
    throw new VoteFoundationError(409, 'VOTE_RETRY_GRANT_NOT_FOUND', 'Retry grant not found for this voter scope');
  }

  const status = String(grant.grant_status || '') as RetryGrantStatus;
  if (status !== 'GRANTED') {
    throw new VoteFoundationError(409, 'VOTE_RETRY_GRANT_INVALID_STATE', `Retry grant is ${status}, expected GRANTED`);
  }

  return grant;
}

async function ensureRetryGrantPrerequisites(trx: any, input: {
  tenantId: number;
  campaignId: number;
  voterId: number;
}) {
  const validity = await trx('vote_ballot_validities')
    .where({
      tenant_id: input.tenantId,
      campaign_id: input.campaignId,
      voter_id: input.voterId,
    })
    .forUpdate()
    .first();

  if (!validity || validity.valid_ballot_id !== null) {
    throw new VoteFoundationError(
      409,
      'VOTE_RETRY_GRANT_PREREQUISITE_MISSING',
      'Retry grant requires no current valid ballot',
    );
  }

  const invalidated = await trx('vote_ballots')
    .where({
      tenant_id: input.tenantId,
      campaign_id: input.campaignId,
      voter_id: input.voterId,
      invalidation_status: 'INVALIDATED',
    })
    .first();

  if (!invalidated) {
    throw new VoteFoundationError(
      409,
      'VOTE_RETRY_GRANT_PREREQUISITE_MISSING',
      'Retry grant can only be created after at least one invalidated ballot exists',
    );
  }
}

async function withVoteTransaction<T>(work: (trx: any) => Promise<T>): Promise<T> {
  return strapi.db.connection.transaction(async (trx: any) => work(trx));
}

async function submitBallot(input: SubmitBallotInput) {
  assertTestHooksAllowed(input.testHooks);
  const tenantId = assertPositiveInt(input.tenantId, 'tenantId');
  const campaignId = assertPositiveInt(input.campaignId, 'campaignId');
  const voterId = assertPositiveInt(input.voterId, 'voterId');
  const retryGrantId = input.retryGrantId === null || input.retryGrantId === undefined
    ? null
    : assertPositiveInt(input.retryGrantId, 'retryGrantId');

  return withVoteTransaction(async (trx) => {
    const campaign = await loadCampaignForUpdate(trx, tenantId, campaignId);
    await sleep(input.testHooks?.waitMsAfterCampaignLock);
    const clockResult = await trx.raw('select clock_timestamp() as now');
    const clockRow = Array.isArray(clockResult?.rows) ? clockResult.rows[0] : null;
    const now = new Date(clockRow?.now || new Date().toISOString());
    if (Number.isNaN(now.getTime())) {
      throw new VoteFoundationError(500, 'VOTE_SERVER_CLOCK_INVALID', 'Unable to obtain reliable server time');
    }
    assertCampaignOpenForSubmit(campaign, now);

    const participantScopeMode = String(campaign.participant_scope_mode || 'ALL_TENANT') as ParticipantScopeMode;
    const participantEligibility = await assertParticipantEligibility(trx, {
      tenantId,
      campaignId,
      voterId,
      participantScopeMode,
    });

    const selections = await loadAndValidateOptions(trx, {
      tenantId,
      campaignId,
      selections: input.selections,
      voteType: String(campaign.vote_type || 'SINGLE') as VoteType,
      minSelections: campaign.min_selections === null ? null : Number(campaign.min_selections),
      maxSelections: campaign.max_selections === null ? null : Number(campaign.max_selections),
      rankCount: campaign.rank_count === null ? null : Number(campaign.rank_count),
      rankScoreConfig: campaign.rank_score_config,
    });

    const validity = await upsertAndLockValidityRow(trx, { tenantId, campaignId, voterId });
    await sleep(input.testHooks?.waitMsAfterValidityLock);

    if (validity.valid_ballot_id) {
      throw new VoteFoundationError(409, 'VOTE_BALLOT_ALREADY_EXISTS', 'User already has an active valid ballot');
    }

    const grantRequired = requiresRetryGrant(validity);
    if (grantRequired && !retryGrantId) {
      throw new VoteFoundationError(
        409,
        'VOTE_RETRY_GRANT_REQUIRED',
        'Resubmission requires a valid retry grant after a previous successful ballot',
      );
    }

    let lockedGrant: any = null;
    if (retryGrantId) {
      lockedGrant = await lockRetryGrant(trx, {
        tenantId,
        campaignId,
        voterId,
        retryGrantId,
      });
      await sleep(input.testHooks?.waitMsAfterGrantLock);
    }

    const submittedAt = now.toISOString();
    const [ballot] = await trx('vote_ballots')
      .insert({
        tenant_id: tenantId,
        campaign_id: campaignId,
        voter_id: voterId,
        invalidation_status: 'ACTIVE',
        submitted_at: submittedAt,
        source_retry_grant_id: lockedGrant ? Number(lockedGrant.id) : null,
        request_idempotency_key: trimText(input.requestIdempotencyKey) || null,
        created_at: submittedAt,
        updated_at: submittedAt,
      })
      .returning(['id']);

    const ballotId = Number(ballot?.id || 0);
    if (!ballotId) {
      throw new VoteFoundationError(500, 'VOTE_BALLOT_CREATE_FAILED', 'Failed to create ballot record');
    }

    const scoreConfig = normalizeScoreConfig(campaign);
    for (let index = 0; index < selections.length; index += 1) {
      const item = selections[index];
      await trx('vote_ballot_items').insert({
        tenant_id: tenantId,
        campaign_id: campaignId,
        ballot_id: ballotId,
        option_id: item.optionId,
        rank_position: item.rankPosition,
        score_applied: computeSelectionScore(String(campaign.vote_type) as VoteType, item.rankPosition, scoreConfig),
        selection_order: index + 1,
        created_at: submittedAt,
        updated_at: submittedAt,
      });
    }

    await trx('vote_ballot_validities')
      .where({ id: Number(validity.id) })
      .update({
        valid_ballot_id: ballotId,
        has_historical_ballot: true,
        revision: Number(validity.revision || 0) + 1,
        updated_at: submittedAt,
      });

    if (!campaign.core_config_locked_at) {
      await trx('vote_campaigns')
        .where({ id: campaignId, tenant_id: tenantId })
        .update({
          core_config_locked_at: submittedAt,
          revision: Number(campaign.revision || 0) + 1,
          updated_at: submittedAt,
        });
    }

    if (input.testHooks?.throwAfterCoreConfigLock) {
      throw new VoteFoundationError(500, 'VOTE_TEST_THROW_AFTER_CORE_LOCK', 'Simulated failure after core config lock');
    }

    if (input.testHooks?.throwAfterBallotInsert) {
      throw new VoteFoundationError(500, 'VOTE_TEST_THROW_AFTER_BALLOT_INSERT', 'Simulated failure after ballot insertion');
    }

    if (lockedGrant) {
      await trx('vote_retry_grants')
        .where({ id: Number(lockedGrant.id) })
        .update({
          grant_status: 'CONSUMED',
          consumed_by_ballot_id: ballotId,
          consumed_at: submittedAt,
          updated_at: submittedAt,
          consume_tx_id: `tx-${campaignId}-${voterId}-${ballotId}`,
        });
    }

    await insertAuditLog(trx, {
      tenantId,
      campaignId,
      actorUserId: voterId,
      actionType: 'BALLOT_SUBMIT',
      targetType: 'vote_ballot',
      targetId: ballotId,
      metadata: {
        selectionCount: selections.length,
        participantEligibility,
        retryGrantConsumed: lockedGrant ? Number(lockedGrant.id) : null,
      },
    });

    return {
      ballotId,
      consumedRetryGrantId: lockedGrant ? Number(lockedGrant.id) : null,
      campaignCoreConfigLockedAt: campaign.core_config_locked_at || submittedAt,
      participantEligibility,
    };
  });
}

async function invalidateBallot(input: InvalidateBallotInput) {
  const tenantId = assertPositiveInt(input.tenantId, 'tenantId');
  const campaignId = assertPositiveInt(input.campaignId, 'campaignId');
  const voterId = assertPositiveInt(input.voterId, 'voterId');
  const ballotId = assertPositiveInt(input.ballotId, 'ballotId');
  const actorUserId = assertPositiveInt(input.actorUserId, 'actorUserId');
  const reason = trimText(input.reason);

  if (!reason) {
    throw new VoteFoundationError(400, 'VOTE_INVALIDATION_REASON_REQUIRED', 'invalidation reason is required');
  }

  return withVoteTransaction(async (trx) => {
    await loadCampaignForUpdate(trx, tenantId, campaignId);
    await assertManagerAccess({ tenantId, campaignId, userId: actorUserId, trx });
    const validity = await upsertAndLockValidityRow(trx, { tenantId, campaignId, voterId });
    if (Number(validity.valid_ballot_id || 0) !== ballotId) {
      throw new VoteFoundationError(
        409,
        'VOTE_INVALIDATION_TARGET_MISMATCH',
        'Ballot invalidation target does not match the current validity pointer',
      );
    }

    const nowIso = new Date().toISOString();
    await trx('vote_ballots')
      .where({
        id: ballotId,
        tenant_id: tenantId,
        campaign_id: campaignId,
        voter_id: voterId,
      })
      .update({
        invalidation_status: 'INVALIDATED',
        invalidated_at: nowIso,
        invalidated_by: actorUserId,
        invalidation_reason: reason,
        updated_at: nowIso,
      });

    await trx('vote_ballot_validities')
      .where({ id: Number(validity.id) })
      .update({
        valid_ballot_id: null,
        revision: Number(validity.revision || 0) + 1,
        updated_at: nowIso,
      });

    await insertAuditLog(trx, {
      tenantId,
      campaignId,
      actorUserId,
      actionType: 'BALLOT_INVALIDATE',
      targetType: 'vote_ballot',
      targetId: ballotId,
      reason,
    });

    return { invalidatedBallotId: ballotId };
  });
}

async function grantRetry(input: GrantRetryInput) {
  const tenantId = assertPositiveInt(input.tenantId, 'tenantId');
  const campaignId = assertPositiveInt(input.campaignId, 'campaignId');
  const voterId = assertPositiveInt(input.voterId, 'voterId');
  const actorUserId = assertPositiveInt(input.actorUserId, 'actorUserId');
  const reason = trimText(input.reason);
  if (!reason) {
    throw new VoteFoundationError(400, 'VOTE_RETRY_GRANT_REASON_REQUIRED', 'retry grant reason is required');
  }

  return withVoteTransaction(async (trx) => {
    await loadCampaignForUpdate(trx, tenantId, campaignId);
    await assertManagerAccess({ tenantId, campaignId, userId: actorUserId, trx });
    await ensureRetryGrantPrerequisites(trx, { tenantId, campaignId, voterId });

    const existingGranted = await trx('vote_retry_grants')
      .where({
        tenant_id: tenantId,
        campaign_id: campaignId,
        user_id: voterId,
        grant_status: 'GRANTED',
      })
      .forUpdate()
      .first();

    if (existingGranted) {
      throw new VoteFoundationError(409, 'VOTE_RETRY_GRANT_ALREADY_EXISTS', 'An active retry grant already exists');
    }

    const nowIso = new Date().toISOString();
    const [created] = await trx('vote_retry_grants')
      .insert({
        tenant_id: tenantId,
        campaign_id: campaignId,
        user_id: voterId,
        grant_status: 'GRANTED',
        reason,
        granted_by: actorUserId,
        granted_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .returning(['id']);

    const grantId = Number(created?.id || 0);
    if (!grantId) {
      throw new VoteFoundationError(500, 'VOTE_RETRY_GRANT_CREATE_FAILED', 'Failed to create retry grant');
    }

    await insertAuditLog(trx, {
      tenantId,
      campaignId,
      actorUserId,
      actionType: 'RETRY_GRANT_CREATE',
      targetType: 'vote_retry_grant',
      targetId: grantId,
      reason,
      metadata: { voterId },
    });

    return { grantId };
  });
}

async function revokeRetryGrant(input: RevokeRetryInput) {
  const tenantId = assertPositiveInt(input.tenantId, 'tenantId');
  const campaignId = assertPositiveInt(input.campaignId, 'campaignId');
  const voterId = assertPositiveInt(input.voterId, 'voterId');
  const grantId = assertPositiveInt(input.grantId, 'grantId');
  const actorUserId = assertPositiveInt(input.actorUserId, 'actorUserId');
  const reason = trimText(input.reason) || 'revoked_by_manager';

  return withVoteTransaction(async (trx) => {
    await loadCampaignForUpdate(trx, tenantId, campaignId);
    await assertManagerAccess({ tenantId, campaignId, userId: actorUserId, trx });
    const grant = await trx('vote_retry_grants')
      .where({
        id: grantId,
        tenant_id: tenantId,
        campaign_id: campaignId,
        user_id: voterId,
      })
      .forUpdate()
      .first();

    if (!grant) {
      throw new VoteFoundationError(404, 'VOTE_RETRY_GRANT_NOT_FOUND', 'Retry grant not found');
    }

    const status = String(grant.grant_status || '') as RetryGrantStatus;
    if (status === 'CONSUMED') {
      throw new VoteFoundationError(409, 'VOTE_RETRY_GRANT_ALREADY_CONSUMED', 'Consumed retry grant cannot be revoked');
    }
    if (status === 'REVOKED') {
      throw new VoteFoundationError(409, 'VOTE_RETRY_GRANT_ALREADY_REVOKED', 'Retry grant is already revoked');
    }

    const nowIso = new Date().toISOString();
    await trx('vote_retry_grants')
      .where({ id: grantId })
      .update({
        grant_status: 'REVOKED',
        revoked_by: actorUserId,
        revoked_at: nowIso,
        updated_at: nowIso,
      });

    await insertAuditLog(trx, {
      tenantId,
      campaignId,
      actorUserId,
      actionType: 'RETRY_GRANT_REVOKE',
      targetType: 'vote_retry_grant',
      targetId: grantId,
      reason,
      metadata: { voterId },
    });

    return { revokedGrantId: grantId };
  });
}

async function closeCampaign(input: { tenantId: number; campaignId: number; actorUserId: number }) {
  const tenantId = assertPositiveInt(input.tenantId, 'tenantId');
  const campaignId = assertPositiveInt(input.campaignId, 'campaignId');
  const actorUserId = assertPositiveInt(input.actorUserId, 'actorUserId');

  return withVoteTransaction(async (trx) => {
    const campaign = await loadCampaignForUpdate(trx, tenantId, campaignId);
    await assertManagerAccess({ tenantId, campaignId, userId: actorUserId, trx });
    if (String(campaign.campaign_status || '') === 'CLOSED') {
      return { campaignId, status: 'CLOSED' };
    }

    const nowIso = new Date().toISOString();
    await trx('vote_campaigns')
      .where({ id: campaignId, tenant_id: tenantId })
      .update({
        campaign_status: 'CLOSED',
        updated_at: nowIso,
        revision: Number(campaign.revision || 0) + 1,
      });

    await insertAuditLog(trx, {
      tenantId,
      campaignId,
      actorUserId,
      actionType: 'CAMPAIGN_CLOSE',
      targetType: 'vote_campaign',
      targetId: campaignId,
    });

    return { campaignId, status: 'CLOSED' };
  });
}

async function revokeCoManager(input: { tenantId: number; campaignId: number; actorUserId: number; targetUserId: number }) {
  const tenantId = assertPositiveInt(input.tenantId, 'tenantId');
  const campaignId = assertPositiveInt(input.campaignId, 'campaignId');
  const actorUserId = assertPositiveInt(input.actorUserId, 'actorUserId');
  const targetUserId = assertPositiveInt(input.targetUserId, 'targetUserId');

  return withVoteTransaction(async (trx) => {
    await loadCampaignForUpdate(trx, tenantId, campaignId);
    await assertManagerAccess({ tenantId, campaignId, userId: actorUserId, requireCreator: true, trx });

    const targetManager = await trx('vote_managers')
      .where({
        tenant_id: tenantId,
        campaign_id: campaignId,
        user_id: targetUserId,
        assignment_status: 'ACTIVE',
      })
      .forUpdate()
      .first();

    if (!targetManager) {
      throw new VoteFoundationError(404, 'VOTE_MANAGER_NOT_FOUND', 'Target manager not found');
    }
    if (String(targetManager.role || '') !== 'CO_MANAGER') {
      throw new VoteFoundationError(409, 'VOTE_MANAGER_ROLE_INVALID', 'Only co-manager can be revoked');
    }

    const nowIso = new Date().toISOString();
    await trx('vote_managers')
      .where({ id: Number(targetManager.id) })
      .update({
        assignment_status: 'INACTIVE',
        revoked_at: nowIso,
        updated_at: nowIso,
      });

    await insertAuditLog(trx, {
      tenantId,
      campaignId,
      actorUserId,
      actionType: 'CO_MANAGER_REVOKE',
      targetType: 'vote_manager',
      targetId: Number(targetManager.id),
      metadata: { targetUserId },
    });

    return { revokedManagerId: Number(targetManager.id) };
  });
}

export {
  VoteFoundationError,
  withVoteTransaction,
  assertManagerAccess,
  assertParticipantEligibility,
  assertCampaignOpenForSubmit,
  computeSelectionScore,
  normalizeScoreConfig,
  submitBallot,
  invalidateBallot,
  grantRetry,
  revokeRetryGrant,
  closeCampaign,
  revokeCoManager,
};
