const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

process.env.STRAVA_SYNC_RUNNER_ENABLED = 'false';
process.env.STRAVA_WEBHOOK_RUNNER_ENABLED = 'false';
process.env.GAME_XP_RUNNER_ENABLED = 'false';
process.env.NODE_ENV = 'test';

if (process.env.COGI_VOTE_TEST_DATABASE !== '1') {
  throw new Error('Vote integration tests require COGI_VOTE_TEST_DATABASE=1');
}

const TENANT_UID = 'api::tenant.tenant';
const USER_UID = 'plugin::users-permissions.user';
const USER_TENANT_UID = 'api::user-tenant.user-tenant';

let app;
let voteFoundation;

function uniqueKey(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function loadTsModule(modulePath) {
  const source = fs.readFileSync(modulePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2019,
      esModuleInterop: true,
    },
    fileName: modulePath,
  });

  const sandbox = {
    module: { exports: {} },
    exports: {},
    require,
    __dirname: path.dirname(modulePath),
    __filename: modulePath,
    process,
    console,
    Buffer,
    setTimeout,
    clearTimeout,
    strapi: global.strapi,
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(transpiled.outputText, sandbox, { filename: modulePath });
  return sandbox.module.exports;
}

async function destroyEntity(uid, id) {
  if (!id) return;
  try {
    await app.db.query(uid).delete({ where: { id } });
  } catch {
    // shared local db cleanup best-effort
  }
}

async function cleanupVoteRows(tenantId) {
  if (!tenantId) return;
  const tables = [
    'vote_audit_logs',
    'vote_ballot_items',
    'vote_ballot_validities',
    'vote_retry_grants',
    'vote_ballots',
    'vote_options',
    'vote_participants',
    'vote_managers',
    'vote_campaigns',
  ];

  for (const tableName of tables) {
    try {
      await app.db.connection(tableName).where({ tenant_id: tenantId }).del();
    } catch {
      // ignore missing tables / cleanup races
    }
  }
}

async function createTenant(prefix) {
  const rows = await app.db.connection('tenants')
    .insert({
      name: `Tenant ${prefix}`,
      code: `${prefix}-code`,
      tenant_status: 'active',
      created_at: new Date(),
      updated_at: new Date(),
    })
    .returning(['id']);
  return Number((Array.isArray(rows) ? rows[0] : rows)?.id || 0);
}

async function createUser(prefix) {
  const user = await app.db.query(USER_UID).create({
    data: {
      username: `${prefix}-user`,
      email: `${prefix}-user@example.test`,
      password: 'Secret123!',
      provider: 'local',
      confirmed: true,
      blocked: false,
      fullName: `User ${prefix}`,
    },
    select: ['id', 'username'],
  });
  return Number(user.id);
}

async function createUserTenant(tenantId, userId) {
  const row = await app.db.query(USER_TENANT_UID).create({
    data: {
      tenant: tenantId,
      user: userId,
      userTenantStatus: 'active',
      joinedAt: new Date().toISOString(),
    },
    select: ['id'],
  });
  return Number(row.id);
}

async function createCampaign(input) {
  const rows = await app.db.connection('vote_campaigns')
    .insert({
      tenant_id: input.tenantId,
      name: input.name || 'Vote Campaign',
      vote_type: input.voteType || 'SINGLE',
      min_selections: input.minSelections ?? null,
      max_selections: input.maxSelections ?? null,
      rank_count: input.rankCount ?? null,
      rank_score_config: input.rankScoreConfig ? JSON.stringify(input.rankScoreConfig) : null,
      campaign_status: input.campaignStatus || 'OPEN',
      open_mode: 'MANUAL',
      participant_scope_mode: input.participantScopeMode || 'ALL_TENANT',
      result_published: false,
      identity_detail_published: false,
      start_at: input.startAt || null,
      end_at: input.endAt || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .returning(['id']);
  return Number((Array.isArray(rows) ? rows[0] : rows)?.id || 0);
}

async function assignManager(input) {
  const rows = await app.db.connection('vote_managers')
    .insert({
      tenant_id: input.tenantId,
      campaign_id: input.campaignId,
      user_id: input.userId,
      role: input.role || 'CO_MANAGER',
      assignment_status: 'ACTIVE',
      assigned_by: input.assignedBy || input.userId,
      assigned_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .returning(['id']);
  return Number((Array.isArray(rows) ? rows[0] : rows)?.id || 0);
}

async function createOption(input) {
  const rows = await app.db.connection('vote_options')
    .insert({
      tenant_id: input.tenantId,
      campaign_id: input.campaignId,
      code: input.code || null,
      title: input.title || 'Option',
      description: null,
      display_order: input.displayOrder || 0,
      is_deleted: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .returning(['id']);
  return Number((Array.isArray(rows) ? rows[0] : rows)?.id || 0);
}

async function addParticipant(input) {
  const rows = await app.db.connection('vote_participants')
    .insert({
      tenant_id: input.tenantId,
      campaign_id: input.campaignId,
      user_id: input.userId,
      participant_status: 'ACTIVE',
      added_by: input.addedBy || input.userId,
      added_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .returning(['id']);
  return Number((Array.isArray(rows) ? rows[0] : rows)?.id || 0);
}

before(async () => {
  const { createStrapi, compileStrapi } = require('@strapi/strapi');
  const appContext = await compileStrapi();
  app = await createStrapi(appContext).load();
  global.strapi = app;

  const dbRow = await app.db.connection.raw('select current_database() as name');
  const dbName = dbRow?.rows?.[0]?.name || dbRow?.rows?.[0]?.current_database || '';
  if (!/vote.*test/i.test(String(dbName))) {
    throw new Error(`Refusing to run Vote integration tests on database "${dbName}"`);
  }

  const servicePath = path.resolve(__dirname, '..', 'src', 'services', 'vote-foundation.ts');
  voteFoundation = loadTsModule(servicePath);
});

after(async () => {
  if (app) await app.destroy();
});

test('vote phase4a: uses at least two real DB connections for concurrency checks', async () => {
  const [leftPid, rightPid] = await Promise.all([
    app.db.connection.transaction(async (trx) => {
      const row = await trx.raw('select pg_backend_pid() as pid');
      return Number(row.rows[0].pid);
    }),
    app.db.connection.transaction(async (trx) => {
      const row = await trx.raw('select pg_backend_pid() as pid');
      return Number(row.rows[0].pid);
    }),
  ]);
  assert.ok(leftPid > 0);
  assert.ok(rightPid > 0);
  assert.notEqual(leftPid, rightPid);
});

test('vote phase4a FIX-01: resubmission requires retry grant when historical ballot exists', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-fix01');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterId = await createUser(`${key}-voter`);
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));

  const userTenantCreator = await createUserTenant(tenantId, creatorId);
  const userTenantVoter = await createUserTenant(tenantId, voterId);
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenantVoter));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenantCreator));

  const campaignId = await createCampaign({ tenantId, name: key, participantScopeMode: 'ALL_TENANT', voteType: 'SINGLE' });
  const optionId = await createOption({ tenantId, campaignId, title: 'Option A' });
  await assignManager({ tenantId, campaignId, userId: creatorId, role: 'CREATOR', assignedBy: creatorId });

  try {
    const first = await voteFoundation.submitBallot({
      tenantId,
      campaignId,
      voterId,
      selections: [{ optionId }],
    });
    assert.ok(first.ballotId > 0);

    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        selections: [{ optionId }],
      }),
      (error) => error?.code === 'VOTE_BALLOT_ALREADY_EXISTS',
    );

    await voteFoundation.invalidateBallot({
      tenantId,
      campaignId,
      voterId,
      ballotId: first.ballotId,
      actorUserId: creatorId,
      reason: 'phase4a-check',
    });

    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        selections: [{ optionId }],
      }),
      (error) => error?.code === 'VOTE_RETRY_GRANT_REQUIRED',
    );

    const grant = await voteFoundation.grantRetry({
      tenantId,
      campaignId,
      voterId,
      actorUserId: creatorId,
      reason: 'grant-retry',
    });
    assert.ok(grant.grantId > 0);

    const second = await voteFoundation.submitBallot({
      tenantId,
      campaignId,
      voterId,
      retryGrantId: grant.grantId,
      selections: [{ optionId }],
    });
    assert.ok(second.ballotId > 0);

    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        retryGrantId: grant.grantId,
        selections: [{ optionId }],
      }),
      (error) => error?.code === 'VOTE_BALLOT_ALREADY_EXISTS',
    );
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a FIX-01 negative paths: revoked/consumed/foreign grants are rejected', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-fix01-neg');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterId = await createUser(`${key}-voter`);
  const otherVoterId = await createUser(`${key}-other`);
  cleanup.push(() => destroyEntity(USER_UID, otherVoterId));
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));

  const memberships = [
    await createUserTenant(tenantId, creatorId),
    await createUserTenant(tenantId, voterId),
    await createUserTenant(tenantId, otherVoterId),
  ];
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[2]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[1]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[0]));

  const campaignId = await createCampaign({ tenantId, name: key, participantScopeMode: 'ALL_TENANT', voteType: 'SINGLE' });
  const optionId = await createOption({ tenantId, campaignId, title: 'Option A' });
  await assignManager({ tenantId, campaignId, userId: creatorId, role: 'CREATOR', assignedBy: creatorId });

  try {
    const first = await voteFoundation.submitBallot({ tenantId, campaignId, voterId, selections: [{ optionId }] });
    await voteFoundation.invalidateBallot({
      tenantId,
      campaignId,
      voterId,
      ballotId: first.ballotId,
      actorUserId: creatorId,
      reason: 'invalidated',
    });

    const otherFirst = await voteFoundation.submitBallot({ tenantId, campaignId, voterId: otherVoterId, selections: [{ optionId }] });
    await voteFoundation.invalidateBallot({
      tenantId,
      campaignId,
      voterId: otherVoterId,
      ballotId: otherFirst.ballotId,
      actorUserId: creatorId,
      reason: 'invalidated-other-voter',
    });

    const foreignGrant = await voteFoundation.grantRetry({
      tenantId,
      campaignId,
      voterId: otherVoterId,
      actorUserId: creatorId,
      reason: 'other-user-grant',
    });

    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        retryGrantId: foreignGrant.grantId,
        selections: [{ optionId }],
      }),
      (error) => error?.code === 'VOTE_RETRY_GRANT_NOT_FOUND',
    );

    const ownGrant = await voteFoundation.grantRetry({
      tenantId,
      campaignId,
      voterId,
      actorUserId: creatorId,
      reason: 'own-grant',
    });
    await voteFoundation.revokeRetryGrant({
      tenantId,
      campaignId,
      voterId,
      grantId: ownGrant.grantId,
      actorUserId: creatorId,
      reason: 'revoke-before-use',
    });

    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        retryGrantId: ownGrant.grantId,
        selections: [{ optionId }],
      }),
      (error) => error?.code === 'VOTE_RETRY_GRANT_INVALID_STATE',
    );

    const consumedGrant = await voteFoundation.grantRetry({
      tenantId,
      campaignId,
      voterId,
      actorUserId: creatorId,
      reason: 'grant-to-consume',
    });
    await voteFoundation.submitBallot({
      tenantId,
      campaignId,
      voterId,
      retryGrantId: consumedGrant.grantId,
      selections: [{ optionId }],
    });

    await assert.rejects(
      async () => voteFoundation.revokeRetryGrant({
        tenantId,
        campaignId,
        voterId,
        grantId: consumedGrant.grantId,
        actorUserId: creatorId,
      }),
      (error) => error?.code === 'VOTE_RETRY_GRANT_ALREADY_CONSUMED',
    );
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a FIX-02: participant scope ALL_TENANT and ASSIGNED eligibility', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-fix02');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterId = await createUser(`${key}-voter`);
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));

  const creatorMembership = await createUserTenant(tenantId, creatorId);
  const voterMembership = await createUserTenant(tenantId, voterId);
  cleanup.push(() => destroyEntity(USER_TENANT_UID, voterMembership));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, creatorMembership));

  const allTenantCampaignId = await createCampaign({
    tenantId,
    name: `${key}-all`,
    participantScopeMode: 'ALL_TENANT',
    voteType: 'SINGLE',
  });
  const allTenantOptionId = await createOption({ tenantId, campaignId: allTenantCampaignId, title: 'ALL option' });
  await assignManager({ tenantId, campaignId: allTenantCampaignId, userId: creatorId, role: 'CREATOR', assignedBy: creatorId });

  const assignedCampaignId = await createCampaign({
    tenantId,
    name: `${key}-assigned`,
    participantScopeMode: 'ASSIGNED',
    voteType: 'SINGLE',
  });
  const assignedOptionId = await createOption({ tenantId, campaignId: assignedCampaignId, title: 'ASSIGNED option' });
  await assignManager({ tenantId, campaignId: assignedCampaignId, userId: creatorId, role: 'CREATOR', assignedBy: creatorId });

  try {
    const allTenantSubmit = await voteFoundation.submitBallot({
      tenantId,
      campaignId: allTenantCampaignId,
      voterId,
      selections: [{ optionId: allTenantOptionId }],
    });
    assert.ok(allTenantSubmit.ballotId > 0);
    assert.equal(allTenantSubmit.participantEligibility.mode, 'ALL_TENANT');

    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId: assignedCampaignId,
        voterId,
        selections: [{ optionId: assignedOptionId }],
      }),
      (error) => error?.code === 'VOTE_PARTICIPANT_NOT_ASSIGNED',
    );

    await addParticipant({ tenantId, campaignId: assignedCampaignId, userId: voterId, addedBy: creatorId });
    const assignedSubmit = await voteFoundation.submitBallot({
      tenantId,
      campaignId: assignedCampaignId,
      voterId,
      selections: [{ optionId: assignedOptionId }],
    });
    assert.ok(assignedSubmit.ballotId > 0);
    assert.equal(assignedSubmit.participantEligibility.mode, 'ASSIGNED');
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a FIX-03: DB subject integrity constraints reject cross-subject pointers', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-fix03');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterAId = await createUser(`${key}-a`);
  const voterBId = await createUser(`${key}-b`);
  cleanup.push(() => destroyEntity(USER_UID, voterBId));
  cleanup.push(() => destroyEntity(USER_UID, voterAId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));

  const memberships = [
    await createUserTenant(tenantId, creatorId),
    await createUserTenant(tenantId, voterAId),
    await createUserTenant(tenantId, voterBId),
  ];
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[2]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[1]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[0]));

  const campaignAId = await createCampaign({ tenantId, name: `${key}-camp-a`, participantScopeMode: 'ALL_TENANT', voteType: 'SINGLE' });
  const campaignBId = await createCampaign({ tenantId, name: `${key}-camp-b`, participantScopeMode: 'ALL_TENANT', voteType: 'SINGLE' });
  const optionAId = await createOption({ tenantId, campaignId: campaignAId, title: 'Option A' });
  const optionBId = await createOption({ tenantId, campaignId: campaignBId, title: 'Option B' });
  await assignManager({ tenantId, campaignId: campaignAId, userId: creatorId, role: 'CREATOR' });
  await assignManager({ tenantId, campaignId: campaignBId, userId: creatorId, role: 'CREATOR' });

  try {
    const submitA = await voteFoundation.submitBallot({ tenantId, campaignId: campaignAId, voterId: voterAId, selections: [{ optionId: optionAId }] });
    const submitB = await voteFoundation.submitBallot({ tenantId, campaignId: campaignBId, voterId: voterBId, selections: [{ optionId: optionBId }] });

    const validityA = await app.db.connection('vote_ballot_validities')
      .where({ tenant_id: tenantId, campaign_id: campaignAId, voter_id: voterAId })
      .first();
    assert.ok(validityA?.id);

    await assert.rejects(
      async () => app.db.connection('vote_ballot_validities')
        .where({ id: validityA.id })
        .update({ valid_ballot_id: submitB.ballotId }),
      (error) => String(error?.code || '') === '23503',
    );

    await assert.rejects(
      async () => app.db.connection('vote_ballot_items').insert({
        tenant_id: tenantId,
        campaign_id: campaignAId,
        ballot_id: submitA.ballotId,
        option_id: optionBId,
        score_applied: 1,
        selection_order: 2,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      (error) => String(error?.code || '') === '23503',
    );
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a FIX-04: core config lock set on first success and rollback-safe', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-fix04');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const voterId = await createUser(`${key}-voter`);
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => cleanupVoteRows(tenantId));

  const membership = await createUserTenant(tenantId, voterId);
  cleanup.push(() => destroyEntity(USER_TENANT_UID, membership));

  const campaignRollbackId = await createCampaign({
    tenantId,
    name: `${key}-rollback`,
    participantScopeMode: 'ALL_TENANT',
    voteType: 'SINGLE',
  });
  const optionRollbackId = await createOption({ tenantId, campaignId: campaignRollbackId, title: 'Rollback option' });

  const campaignSuccessId = await createCampaign({
    tenantId,
    name: `${key}-success`,
    participantScopeMode: 'ALL_TENANT',
    voteType: 'SINGLE',
  });
  const optionSuccessId = await createOption({ tenantId, campaignId: campaignSuccessId, title: 'Success option' });

  try {
    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId: campaignRollbackId,
        voterId,
        selections: [{ optionId: optionRollbackId }],
        testHooks: { throwAfterCoreConfigLock: true },
      }),
      (error) => error?.code === 'VOTE_TEST_THROW_AFTER_CORE_LOCK',
    );

    const rollbackCampaign = await app.db.connection('vote_campaigns').where({ id: campaignRollbackId }).first();
    assert.equal(rollbackCampaign.core_config_locked_at, null);
    const rollbackBallotCount = await app.db.connection('vote_ballots')
      .where({ tenant_id: tenantId, campaign_id: campaignRollbackId, voter_id: voterId })
      .count({ total: '*' })
      .first();
    assert.equal(Number(rollbackBallotCount.total), 0);

    await voteFoundation.submitBallot({
      tenantId,
      campaignId: campaignSuccessId,
      voterId,
      selections: [{ optionId: optionSuccessId }],
    });

    const successCampaign = await app.db.connection('vote_campaigns').where({ id: campaignSuccessId }).first();
    assert.ok(successCampaign.core_config_locked_at);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a FIX-05: submit/submit concurrency and submit/close ordering', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-fix05');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterId = await createUser(`${key}-voter`);
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));

  const memberships = [
    await createUserTenant(tenantId, creatorId),
    await createUserTenant(tenantId, voterId),
  ];
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[1]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[0]));

  const campaignId = await createCampaign({ tenantId, name: key, participantScopeMode: 'ALL_TENANT', voteType: 'SINGLE' });
  const optionId = await createOption({ tenantId, campaignId, title: 'Option A' });
  await assignManager({ tenantId, campaignId, userId: creatorId, role: 'CREATOR' });

  try {
    const [left, right] = await Promise.allSettled([
      voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        selections: [{ optionId }],
        testHooks: { waitMsAfterValidityLock: 250 },
      }),
      voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        selections: [{ optionId }],
      }),
    ]);

    const fulfilledCount = [left, right].filter((item) => item.status === 'fulfilled').length;
    const rejectedCount = [left, right].filter((item) => item.status === 'rejected').length;
    assert.equal(fulfilledCount, 1);
    assert.equal(rejectedCount, 1);
    const ballotCountRow = await app.db.connection('vote_ballots')
      .count('* as total')
      .where({ tenant_id: tenantId, campaign_id: campaignId, voter_id: voterId })
      .first();
    assert.equal(Number(ballotCountRow?.total || 0), 1);

    const nextVoterId = await createUser(`${key}-next-voter`);
    cleanup.push(() => destroyEntity(USER_UID, nextVoterId));
    const nextMembership = await createUserTenant(tenantId, nextVoterId);
    cleanup.push(() => destroyEntity(USER_TENANT_UID, nextMembership));

    const submitPromise = voteFoundation.submitBallot({
      tenantId,
      campaignId,
      voterId: nextVoterId,
      selections: [{ optionId }],
      testHooks: { waitMsAfterCampaignLock: 250 },
    });
    const closePromise = voteFoundation.closeCampaign({ tenantId, campaignId, actorUserId: creatorId });
    const [submitResult, closeResult] = await Promise.all([submitPromise, closePromise]);
    assert.ok(submitResult.ballotId > 0);
    assert.equal(closeResult.status, 'CLOSED');

    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId: await createUser(`${key}-after-close`),
        selections: [{ optionId }],
      }),
      (error) => error?.code === 'VOTE_CAMPAIGN_CLOSED',
    );
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a FIX-05/FIX-01: submit vs revoke grant race and rollback between ballot/consume', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-fix05-race');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterId = await createUser(`${key}-voter`);
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));

  const memberships = [
    await createUserTenant(tenantId, creatorId),
    await createUserTenant(tenantId, voterId),
  ];
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[1]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[0]));

  const campaignId = await createCampaign({ tenantId, name: key, participantScopeMode: 'ALL_TENANT', voteType: 'SINGLE' });
  const optionId = await createOption({ tenantId, campaignId, title: 'Option A' });
  await assignManager({ tenantId, campaignId, userId: creatorId, role: 'CREATOR' });

  try {
    const first = await voteFoundation.submitBallot({ tenantId, campaignId, voterId, selections: [{ optionId }] });
    await voteFoundation.invalidateBallot({
      tenantId,
      campaignId,
      voterId,
      ballotId: first.ballotId,
      actorUserId: creatorId,
      reason: 'invalidate-for-retry',
    });

    const rollbackGrant = await voteFoundation.grantRetry({
      tenantId,
      campaignId,
      voterId,
      actorUserId: creatorId,
      reason: 'rollback-grant',
    });

    await assert.rejects(
      async () => voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        retryGrantId: rollbackGrant.grantId,
        selections: [{ optionId }],
        testHooks: { throwAfterBallotInsert: true },
      }),
      (error) => error?.code === 'VOTE_TEST_THROW_AFTER_BALLOT_INSERT',
    );

    const rollbackGrantRow = await app.db.connection('vote_retry_grants').where({ id: rollbackGrant.grantId }).first();
    assert.equal(rollbackGrantRow.grant_status, 'GRANTED');

    const raceGrant = rollbackGrant;

    const [submitRace, revokeRace] = await Promise.allSettled([
      voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        retryGrantId: raceGrant.grantId,
        selections: [{ optionId }],
        testHooks: { waitMsAfterGrantLock: 200 },
      }),
      voteFoundation.revokeRetryGrant({
        tenantId,
        campaignId,
        voterId,
        grantId: raceGrant.grantId,
        actorUserId: creatorId,
      }),
    ]);

    const raceStatuses = [submitRace.status, revokeRace.status];
    assert.ok(raceStatuses.includes('fulfilled'));

    if (submitRace.status === 'fulfilled') {
      assert.ok(submitRace.value.ballotId > 0);
      assert.equal(revokeRace.status, 'rejected');
    } else {
      const code = submitRace.reason?.code;
      assert.ok(code === 'VOTE_RETRY_GRANT_INVALID_STATE' || code === 'VOTE_RETRY_GRANT_NOT_FOUND' || code === '23505');
      assert.equal(revokeRace.status, 'fulfilled');
    }
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a R1-01: submit waits past deadline is rejected after campaign lock', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-r101');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterId = await createUser(`${key}-voter`);
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));
  const memberships = [
    await createUserTenant(tenantId, creatorId),
    await createUserTenant(tenantId, voterId),
  ];
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[1]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[0]));
  const campaignId = await createCampaign({
    tenantId,
    name: key,
    participantScopeMode: 'ALL_TENANT',
    voteType: 'SINGLE',
    endAt: new Date(Date.now() + 150),
  });
  const optionId = await createOption({ tenantId, campaignId, title: 'Deadline Option' });
  await assignManager({ tenantId, campaignId, userId: creatorId, role: 'CREATOR' });

  try {
    await assert.rejects(
      voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        selections: [{ optionId }],
        testHooks: { waitMsAfterCampaignLock: 350 },
      }),
      (error) => error?.code === 'VOTE_CAMPAIGN_EXPIRED',
    );
    const ballots = await app.db.connection('vote_ballots').where({ tenant_id: tenantId, campaign_id: campaignId, voter_id: voterId });
    assert.equal(ballots.length, 0);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a R1-02: assigned participant requires active tenant membership', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-r102');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterId = await createUser(`${key}-voter`);
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));
  const creatorMembership = await createUserTenant(tenantId, creatorId);
  const voterMembership = await createUserTenant(tenantId, voterId);
  cleanup.push(() => destroyEntity(USER_TENANT_UID, voterMembership));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, creatorMembership));
  const campaignId = await createCampaign({ tenantId, name: key, participantScopeMode: 'ASSIGNED', voteType: 'SINGLE' });
  const optionId = await createOption({ tenantId, campaignId, title: 'Assigned Option' });
  await assignManager({ tenantId, campaignId, userId: creatorId, role: 'CREATOR' });
  await addParticipant({ tenantId, campaignId, userId: voterId, addedBy: creatorId });

  try {
    await app.db.connection('user_tenants')
      .where({ id: voterMembership })
      .update({ user_tenant_status: 'inactive', updated_at: new Date().toISOString() });

    await assert.rejects(
      voteFoundation.submitBallot({
        tenantId,
        campaignId,
        voterId,
        selections: [{ optionId }],
      }),
      (error) => error?.code === 'VOTE_TENANT_MEMBERSHIP_REQUIRED',
    );
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a R1-04: retry grant cannot be created before invalidation or while ballot is valid', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-r104');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const voterId = await createUser(`${key}-voter`);
  cleanup.push(() => destroyEntity(USER_UID, voterId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));
  const memberships = [
    await createUserTenant(tenantId, creatorId),
    await createUserTenant(tenantId, voterId),
  ];
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[1]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[0]));
  const campaignId = await createCampaign({ tenantId, name: key, participantScopeMode: 'ALL_TENANT', voteType: 'SINGLE' });
  await createOption({ tenantId, campaignId, title: 'Grant Option' });
  await assignManager({ tenantId, campaignId, userId: creatorId, role: 'CREATOR' });

  try {
    await assert.rejects(
      voteFoundation.grantRetry({
        tenantId,
        campaignId,
        voterId,
        actorUserId: creatorId,
        reason: 'before-first-invalidation',
      }),
      (error) => error?.code === 'VOTE_RETRY_GRANT_PREREQUISITE_MISSING',
    );
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a FIX-05: creator-only co-manager revoke authorization', async () => {
  const cleanup = [];
  const key = uniqueKey('vote-fix05-manager');
  const tenantId = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantId));
  const creatorId = await createUser(`${key}-creator`);
  const coManagerId = await createUser(`${key}-co-manager`);
  const outsiderManagerId = await createUser(`${key}-outsider-manager`);
  cleanup.push(() => destroyEntity(USER_UID, outsiderManagerId));
  cleanup.push(() => destroyEntity(USER_UID, coManagerId));
  cleanup.push(() => destroyEntity(USER_UID, creatorId));
  cleanup.push(() => cleanupVoteRows(tenantId));

  const memberships = [
    await createUserTenant(tenantId, creatorId),
    await createUserTenant(tenantId, coManagerId),
    await createUserTenant(tenantId, outsiderManagerId),
  ];
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[2]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[1]));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, memberships[0]));

  const campaignId = await createCampaign({ tenantId, name: key, participantScopeMode: 'ALL_TENANT', voteType: 'SINGLE' });
  await assignManager({ tenantId, campaignId, userId: creatorId, role: 'CREATOR' });
  await assignManager({ tenantId, campaignId, userId: coManagerId, role: 'CO_MANAGER', assignedBy: creatorId });
  await assignManager({ tenantId, campaignId, userId: outsiderManagerId, role: 'CO_MANAGER', assignedBy: creatorId });

  try {
    await assert.rejects(
      async () => voteFoundation.revokeCoManager({
        tenantId,
        campaignId,
        actorUserId: coManagerId,
        targetUserId: outsiderManagerId,
      }),
      (error) => error?.code === 'VOTE_CREATOR_SCOPE_REQUIRED',
    );

    const revoked = await voteFoundation.revokeCoManager({
      tenantId,
      campaignId,
      actorUserId: creatorId,
      targetUserId: coManagerId,
    });
    assert.ok(revoked.revokedManagerId > 0);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('vote phase4a FIX-06: physical constraints metadata exists after restart and migration re-run', async () => {
  const result = await app.db.connection.raw(`
    select
      c.conname as constraint_name,
      c.contype as constraint_type
    from pg_constraint c
    where c.conname in (
      'vote_ballot_validities_pointer_subject_fk',
      'vote_ballot_items_ballot_subject_fk',
      'vote_ballot_items_option_subject_fk',
      'vote_retry_grants_consumed_ballot_subject_fk'
    )
    order by c.conname
  `);

  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const names = rows.map((row) => row.constraint_name);
  assert.deepEqual(names, [
    'vote_ballot_items_ballot_subject_fk',
    'vote_ballot_items_option_subject_fk',
    'vote_ballot_validities_pointer_subject_fk',
    'vote_retry_grants_consumed_ballot_subject_fk',
  ]);
});
