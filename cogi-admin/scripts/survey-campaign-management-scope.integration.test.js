const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.STRAVA_SYNC_RUNNER_ENABLED = 'false';
process.env.STRAVA_WEBHOOK_RUNNER_ENABLED = 'false';

const TENANT_UID = 'api::tenant.tenant';
const USER_UID = 'plugin::users-permissions.user';
const USER_TENANT_UID = 'api::user-tenant.user-tenant';
const SURVEY_TEMPLATE_UID = 'api::survey-template.survey-template';
const SURVEY_CAMPAIGN_UID = 'api::survey-campaign.survey-campaign';
const SURVEY_ASSIGNMENT_UID = 'api::survey-assignment.survey-assignment';
const SURVEY_CAMPAIGN_USER_ASSIGNMENT_UID = 'api::survey-campaign-user-assignment.survey-campaign-user-assignment';

let app;
let managementController;
let campaignAssignmentService;

function uniqueKey(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildCtx({ tenantId, userId, body = {}, params = {}, query = {}, files = {} } = {}) {
  return {
    params,
    query,
    state: {
      user: userId ? { id: userId, blocked: false } : undefined,
      tenantId,
    },
    request: {
      body,
      query,
      files,
      headers: {},
      header: {},
    },
    status: 200,
    body: null,
    set() {},
    throw(status, message) {
      const error = new Error(message || 'error');
      error.status = status;
      throw error;
    },
    badRequest(message) {
      this.status = 400;
      this.body = { error: { message } };
      return this.body;
    },
    unauthorized(message) {
      this.status = 401;
      this.body = { error: { message } };
      return this.body;
    },
    forbidden(message) {
      this.status = 403;
      this.body = { error: { message } };
      return this.body;
    },
    notFound(message) {
      this.status = 404;
      this.body = { error: { message } };
      return this.body;
    },
    conflict(message) {
      this.status = 409;
      this.body = { error: { message } };
      return this.body;
    },
    internalServerError(message) {
      this.status = 500;
      this.body = { error: { message } };
      return this.body;
    },
  };
}

async function destroyEntity(uid, id) {
  if (!id) return;
  try {
    await app.db.query(uid).delete({ where: { id } });
  } catch {
    // ignore cleanup failures in shared local DB
  }
}

async function createTenant(prefix) {
  const now = new Date();
  const rows = await app.db.connection('tenants')
    .insert({
      name: `Tenant ${prefix}`,
      code: `${prefix}-code`,
      tenant_status: 'active',
      created_at: now,
      updated_at: now,
    })
    .returning(['id', 'code', 'name']);
  const row = Array.isArray(rows) ? rows[0] : rows;
  return {
    id: Number(row?.id || 0),
    code: String(row?.code || ''),
    name: String(row?.name || ''),
  };
}

async function createUser(prefix) {
  return app.db.query(USER_UID).create({
    data: {
      username: `${prefix}-user`,
      email: `${prefix}-user@example.test`,
      password: 'Secret123!',
      provider: 'local',
      confirmed: true,
      blocked: false,
      fullName: `User ${prefix}`,
    },
    select: ['id', 'username', 'email', 'fullName'],
  });
}

async function createUserTenant(userId, tenantId) {
  return app.db.query(USER_TENANT_UID).create({
    data: {
      user: userId,
      tenant: tenantId,
      userTenantStatus: 'active',
      joinedAt: new Date().toISOString(),
    },
    select: ['id'],
  });
}

async function createSurveyTemplate(prefix, tenantId) {
  return app.db.query(SURVEY_TEMPLATE_UID).create({
    data: {
      name: `Template ${prefix}`,
      code: `${prefix}-tpl`,
      type: 'TEACHING_EVALUATION',
      isActive: true,
      tenant: tenantId,
    },
    select: ['id', 'code', 'name'],
  });
}

async function createSurveyCampaign(prefix, tenantId, templateId) {
  return app.db.query(SURVEY_CAMPAIGN_UID).create({
    data: {
      name: `Campaign ${prefix}`,
      campaignStatus: 'OPEN',
      survey_template: templateId,
      tenant: tenantId,
    },
    select: ['id', 'name'],
  });
}

before(async () => {
  const { createStrapi, compileStrapi } = require('@strapi/strapi');
  const appContext = await compileStrapi();
  app = await createStrapi(appContext).load();
  global.strapi = app;
  managementController = app.controller('api::survey-campaign-management.survey-campaign-management');
  campaignAssignmentService = app.service('api::survey-campaign-user-assignment.survey-campaign-user-assignment');
});

after(async () => {
  if (app) await app.destroy();
});

test('campaign assignment: concurrent assign creates one active assignment and one 409', async () => {
  const cleanup = [];
  const key = uniqueKey('scm-concurrent');
  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));

  const manager = await createUser(`${key}-manager`);
  cleanup.push(() => destroyEntity(USER_UID, manager.id));
  const admin = await createUser(`${key}-admin`);
  cleanup.push(() => destroyEntity(USER_UID, admin.id));

  const userTenant1 = await createUserTenant(manager.id, tenant.id);
  const userTenant2 = await createUserTenant(admin.id, tenant.id);
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenant1.id));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenant2.id));

  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));

  try {
    const payload = {
      campaign: campaign.id,
      user: manager.id,
      note: 'concurrent-test',
    };
    const [first, second] = await Promise.allSettled([
      campaignAssignmentService.createTenantSurveyCampaignUserAssignment(payload, tenant.id, { id: admin.id }),
      campaignAssignmentService.createTenantSurveyCampaignUserAssignment(payload, tenant.id, { id: admin.id }),
    ]);

    const successCount = [first, second].filter((item) => item.status === 'fulfilled').length;
    const conflictCount = [first, second].filter((item) => item.status === 'rejected' && Number(item.reason?.status || 0) === 409).length;
    assert.equal(successCount, 1);
    assert.equal(conflictCount, 1);

    const rows = await app.db.query(SURVEY_CAMPAIGN_USER_ASSIGNMENT_UID).findMany({
      where: {
        $and: [
          { tenant: { id: { $eq: tenant.id } } },
          { campaign: { id: { $eq: campaign.id } } },
          { user: { id: { $eq: manager.id } } },
          { assignmentStatus: 'active' },
        ],
      },
      select: ['id'],
    });
    assert.equal(rows.length, 1);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('managed workspace: user cannot access unassigned campaign, can access assigned campaign', async () => {
  const cleanup = [];
  const key = uniqueKey('scm-scope');
  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const manager = await createUser(`${key}-manager`);
  cleanup.push(() => destroyEntity(USER_UID, manager.id));
  const admin = await createUser(`${key}-admin`);
  cleanup.push(() => destroyEntity(USER_UID, admin.id));
  const userTenant1 = await createUserTenant(manager.id, tenant.id);
  const userTenant2 = await createUserTenant(admin.id, tenant.id);
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenant1.id));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenant2.id));

  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const assignedCampaign = await createSurveyCampaign(`${key}-assigned`, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, assignedCampaign.id));
  const unassignedCampaign = await createSurveyCampaign(`${key}-other`, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, unassignedCampaign.id));

  const assignment = await campaignAssignmentService.createTenantSurveyCampaignUserAssignment({
    campaign: assignedCampaign.id,
    user: manager.id,
  }, tenant.id, { id: admin.id });
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_USER_ASSIGNMENT_UID, assignment.id));

  try {
    const allowedCtx = buildCtx({
      tenantId: tenant.id,
      userId: manager.id,
      params: { id: assignedCampaign.id },
    });
    await managementController.getMyCampaignDetail(allowedCtx);
    assert.equal(allowedCtx.status, 200);
    assert.equal(Number(allowedCtx.body?.data?.id || 0), assignedCampaign.id);

    const deniedCtx = buildCtx({
      tenantId: tenant.id,
      userId: manager.id,
      params: { id: unassignedCampaign.id },
    });
    await managementController.getMyCampaignDetail(deniedCtx);
    assert.equal(deniedCtx.status, 403);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('managed workspace: cross-tenant isolation blocks access', async () => {
  const cleanup = [];
  const key = uniqueKey('scm-cross-tenant');
  const tenantA = await createTenant(`${key}-a`);
  const tenantB = await createTenant(`${key}-b`);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantA.id));
  cleanup.push(() => destroyEntity(TENANT_UID, tenantB.id));

  const manager = await createUser(`${key}-manager`);
  cleanup.push(() => destroyEntity(USER_UID, manager.id));
  const admin = await createUser(`${key}-admin`);
  cleanup.push(() => destroyEntity(USER_UID, admin.id));
  const userTenantA1 = await createUserTenant(manager.id, tenantA.id);
  const userTenantA2 = await createUserTenant(admin.id, tenantA.id);
  const userTenantB1 = await createUserTenant(manager.id, tenantB.id);
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenantA1.id));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenantA2.id));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenantB1.id));

  const templateA = await createSurveyTemplate(`${key}-a`, tenantA.id);
  const templateB = await createSurveyTemplate(`${key}-b`, tenantB.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, templateA.id));
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, templateB.id));
  const campaignA = await createSurveyCampaign(`${key}-a`, tenantA.id, templateA.id);
  const campaignB = await createSurveyCampaign(`${key}-b`, tenantB.id, templateB.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaignA.id));
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaignB.id));

  const assignmentA = await campaignAssignmentService.createTenantSurveyCampaignUserAssignment({
    campaign: campaignA.id,
    user: manager.id,
  }, tenantA.id, { id: admin.id });
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_USER_ASSIGNMENT_UID, assignmentA.id));

  try {
    const deniedCrossTenantCtx = buildCtx({
      tenantId: tenantB.id,
      userId: manager.id,
      params: { id: campaignA.id },
    });
    await managementController.getMyCampaignDetail(deniedCrossTenantCtx);
    assert.equal(deniedCrossTenantCtx.status, 403);

    const deniedNoAssignmentCtx = buildCtx({
      tenantId: tenantB.id,
      userId: manager.id,
      params: { id: campaignB.id },
    });
    await managementController.getMyCampaignDetail(deniedNoAssignmentCtx);
    assert.equal(deniedNoAssignmentCtx.status, 403);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('managed workspace: report/export/reset/restore endpoints enforce campaign scope', async () => {
  const cleanup = [];
  const key = uniqueKey('scm-endpoint-scope');
  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const manager = await createUser(`${key}-manager`);
  cleanup.push(() => destroyEntity(USER_UID, manager.id));
  const admin = await createUser(`${key}-admin`);
  cleanup.push(() => destroyEntity(USER_UID, admin.id));
  const student = await createUser(`${key}-student`);
  cleanup.push(() => destroyEntity(USER_UID, student.id));
  const userTenant1 = await createUserTenant(manager.id, tenant.id);
  const userTenant2 = await createUserTenant(admin.id, tenant.id);
  const userTenant3 = await createUserTenant(student.id, tenant.id);
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenant1.id));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenant2.id));
  cleanup.push(() => destroyEntity(USER_TENANT_UID, userTenant3.id));

  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const allowedCampaign = await createSurveyCampaign(`${key}-allowed`, tenant.id, template.id);
  const deniedCampaign = await createSurveyCampaign(`${key}-denied`, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, allowedCampaign.id));
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, deniedCampaign.id));

  const assignment = await campaignAssignmentService.createTenantSurveyCampaignUserAssignment({
    campaign: allowedCampaign.id,
    user: manager.id,
  }, tenant.id, { id: admin.id });
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_USER_ASSIGNMENT_UID, assignment.id));

  const surveyAssignment = await app.db.query(SURVEY_ASSIGNMENT_UID).create({
    data: {
      tenant: tenant.id,
      survey_campaign: deniedCampaign.id,
      respondent: student.id,
      contextType: 'GRADUATION_EXIT',
      dedupeKey: `temporary-${Date.now()}`,
      isDeleted: true,
      deletedAt: new Date().toISOString(),
      deletedBy: admin.id,
    },
    select: ['id'],
  });
  cleanup.push(() => destroyEntity(SURVEY_ASSIGNMENT_UID, surveyAssignment.id));

  try {
    const resetCtx = buildCtx({ tenantId: tenant.id, userId: manager.id, params: { id: deniedCampaign.id } });
    await managementController.resetMyCampaignResponses(resetCtx);
    assert.equal(resetCtx.status, 403);

    const summaryCtx = buildCtx({ tenantId: tenant.id, userId: manager.id, params: { id: deniedCampaign.id } });
    await managementController.reportSummary(summaryCtx);
    assert.equal(summaryCtx.status, 403);

    const exportCtx = buildCtx({ tenantId: tenant.id, userId: manager.id, params: { campaignId: deniedCampaign.id } });
    await managementController.exportProgress(exportCtx);
    assert.equal(exportCtx.status, 403);

    const restoreCtx = buildCtx({ tenantId: tenant.id, userId: manager.id, params: { id: surveyAssignment.id } });
    await managementController.restoreMyCampaignAssignment(restoreCtx);
    assert.equal(restoreCtx.status, 403);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});
