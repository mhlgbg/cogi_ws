const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const XLSX = require('xlsx');

process.env.STRAVA_SYNC_RUNNER_ENABLED = 'false';
process.env.STRAVA_WEBHOOK_RUNNER_ENABLED = 'false';

const TENANT_UID = 'api::tenant.tenant';
const USER_UID = 'plugin::users-permissions.user';
const SURVEY_TEMPLATE_UID = 'api::survey-template.survey-template';
const SURVEY_CAMPAIGN_UID = 'api::survey-campaign.survey-campaign';
const SURVEY_ASSIGNMENT_UID = 'api::survey-assignment.survey-assignment';
const SURVEY_RESPONSE_UID = 'api::survey-response.survey-response';
const SURVEY_SECTION_UID = 'api::survey-section.survey-section';
const SURVEY_QUESTION_UID = 'api::survey-question.survey-question';
const SURVEY_ANSWER_UID = 'api::survey-answer.survey-answer';

const INDEX_NAME = 'ux_survey_assignments_active_dedupe_key';
const CONSTRAINT_NAME = 'ck_survey_assignments_active_dedupe_key';

let app;
let surveyAssignmentController;
let surveyCampaignController;
let identity;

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
    // ignore cleanup failures in shared local DB
  }
}

function buildCtx({ tenantId, userId, body = {}, params = {}, query = {}, files = {} } = {}) {
  return {
    params,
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
      username: `${prefix}-student`,
      email: `${prefix}-student@example.test`,
      password: 'Secret123!',
      provider: 'local',
      confirmed: true,
      blocked: false,
      fullName: `Student ${prefix}`,
    },
    select: ['id', 'username', 'email', 'fullName'],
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

async function createSurveySection(prefix, tenantId, templateId) {
  return app.db.query(SURVEY_SECTION_UID).create({
    data: {
      title: `Section ${prefix}`,
      order: 1,
      survey_template: templateId,
      tenant: tenantId,
    },
    select: ['id', 'title'],
  });
}

async function createSurveyQuestion(prefix, tenantId, sectionId) {
  return app.db.query(SURVEY_QUESTION_UID).create({
    data: {
      content: `Question ${prefix}`,
      type: 'TEXT',
      isRequired: true,
      order: 1,
      survey_section: sectionId,
      tenant: tenantId,
    },
    select: ['id', 'content'],
  });
}

function buildCreatePayload(user, options = {}) {
  return {
    campaignId: options.campaignId,
    studentCode: user.username,
    contextType: options.contextType || 'COURSE_LECTURER',
    courseId: options.courseId || 'cs101',
    courseName: options.courseName || 'Course 101',
    classSectionId: options.classSectionId || 'a1',
    lecturerId: options.lecturerId || 'gv001',
    lecturerName: options.lecturerName || 'Lecturer 1',
  };
}

function buildWorkbookBuffer(rows) {
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Assignments');
  return XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
}

async function listAssignmentsByCampaign(campaignId, tenantId) {
  return app.db.query(SURVEY_ASSIGNMENT_UID).findMany({
    where: {
      $and: [
        { survey_campaign: { id: { $eq: campaignId } } },
        { tenant: { id: { $eq: tenantId } } },
      ],
    },
    select: ['id', 'dedupeKey', 'isDeleted', 'courseId', 'classSectionId', 'lecturerId', 'contextType'],
    populate: {
      respondent: { select: ['id', 'username'] },
      survey_campaign: { select: ['id'] },
      tenant: { select: ['id'] },
    },
  });
}

async function fetchIndexAndConstraintStatus() {
  const [indexResult, constraintResult] = await Promise.all([
    app.db.connection.raw(`
      SELECT ix.indisvalid, ix.indisready
      FROM pg_class idx
      JOIN pg_index ix ON ix.indexrelid = idx.oid
      JOIN pg_class tbl ON tbl.oid = ix.indrelid
      JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
      WHERE ns.nspname = current_schema()
        AND tbl.relname = 'survey_assignments'
        AND idx.relname = '${INDEX_NAME}'
      LIMIT 1
    `),
    app.db.connection.raw(`
      SELECT convalidated
      FROM pg_constraint
      WHERE conname = '${CONSTRAINT_NAME}'
      LIMIT 1
    `),
  ]);

  const indexRow = Array.isArray(indexResult?.rows) ? indexResult.rows[0] : null;
  const constraintRow = Array.isArray(constraintResult?.rows) ? constraintResult.rows[0] : null;
  return {
    indexValid: Boolean(indexRow?.indisvalid),
    indexReady: Boolean(indexRow?.indisready),
    constraintValidated: Boolean(constraintRow?.convalidated),
  };
}

before(async () => {
  const { createStrapi, compileStrapi } = require('@strapi/strapi');
  const appContext = await compileStrapi();
  app = await createStrapi(appContext).load();
  global.strapi = app;
  surveyAssignmentController = app.controller('api::survey-assignment.survey-assignment');
  surveyCampaignController = app.controller('api::survey-campaign.survey-campaign');

  const identityPath = path.resolve(__dirname, '..', 'src', 'api', 'survey-assignment', 'services', 'assignment-identity.ts');
  identity = loadTsModule(identityPath);
});

after(async () => {
  if (app) await app.destroy();
});

test('phase2b acceptance: create first time succeeds and duplicate create returns 409', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-create');

  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const user = await createUser(key);
  cleanup.push(() => destroyEntity(USER_UID, user.id));
  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));

  try {
    const firstCtx = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: buildCreatePayload(user, { campaignId: campaign.id }),
    });
    await surveyAssignmentController.create(firstCtx);
    assert.equal(firstCtx.status, 200);
    assert.equal(Boolean(firstCtx.body?.success), true);

    const duplicateCtx = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: buildCreatePayload(user, {
        campaignId: campaign.id,
        courseId: '  CS101  ',
        classSectionId: ' A1 ',
        lecturerId: ' gv001 ',
      }),
    });
    await surveyAssignmentController.create(duplicateCtx);
    assert.equal(duplicateCtx.status, 409);

    const rows = await listAssignmentsByCampaign(campaign.id, tenant.id);
    assert.equal(rows.filter((row) => row.isDeleted !== true).length, 1);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: concurrent create returns exactly one success and one 409', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-concurrent-create');

  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const user = await createUser(key);
  cleanup.push(() => destroyEntity(USER_UID, user.id));
  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));

  try {
    const payload = buildCreatePayload(user, { campaignId: campaign.id, courseId: 'cs102', classSectionId: 'b1', lecturerId: 'gv002' });
    const leftCtx = buildCtx({ tenantId: tenant.id, userId: user.id, body: payload });
    const rightCtx = buildCtx({ tenantId: tenant.id, userId: user.id, body: payload });

    await Promise.all([surveyAssignmentController.create(leftCtx), surveyAssignmentController.create(rightCtx)]);
    const statuses = [leftCtx.status, rightCtx.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const rows = await listAssignmentsByCampaign(campaign.id, tenant.id);
    assert.equal(rows.filter((row) => row.isDeleted !== true).length, 1);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: import handles in-file duplicates and re-import as skipped existing', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-import');

  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const userA = await createUser(`${key}-a`);
  cleanup.push(() => destroyEntity(USER_UID, userA.id));
  const userB = await createUser(`${key}-b`);
  cleanup.push(() => destroyEntity(USER_UID, userB.id));
  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));

  const rows = [
    { studentCode: userA.username, courseId: 'math1', courseName: 'Math 1', classSectionId: 'c1', lecturerId: 'lec1', lecturerName: 'Lec 1' },
    { studentCode: userA.username, courseId: ' MATH1 ', courseName: 'Math 1', classSectionId: ' C1 ', lecturerId: ' LEC1 ', lecturerName: 'Lec 1' },
    { studentCode: userB.username, courseId: 'phys1', courseName: 'Physics 1', classSectionId: 'c2', lecturerId: 'lec2', lecturerName: 'Lec 2' },
  ];
  const buffer = buildWorkbookBuffer(rows);

  try {
    const importCtx = buildCtx({
      tenantId: tenant.id,
      userId: userA.id,
      body: { campaignId: campaign.id, contextType: 'COURSE_LECTURER' },
      files: { file: { buffer } },
    });
    await surveyCampaignController.importAssignments(importCtx);
    assert.equal(importCtx.status, 200);
    assert.equal(importCtx.body?.data?.created, 2);
    assert.equal(importCtx.body?.data?.skipped, 1);

    const reimportCtx = buildCtx({
      tenantId: tenant.id,
      userId: userA.id,
      body: { campaignId: campaign.id, contextType: 'COURSE_LECTURER' },
      files: { file: { buffer } },
    });
    await surveyCampaignController.importAssignments(reimportCtx);
    assert.equal(reimportCtx.status, 200);
    assert.equal(reimportCtx.body?.data?.created, 0);
    assert.equal(reimportCtx.body?.data?.skipped, 3);

    const activeRows = (await listAssignmentsByCampaign(campaign.id, tenant.id))
      .filter((row) => row.isDeleted !== true);
    assert.equal(activeRows.length, 2);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: soft-delete then create new succeeds, restore old conflicts with 409', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-soft-delete-restore');

  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const user = await createUser(key);
  cleanup.push(() => destroyEntity(USER_UID, user.id));
  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));

  try {
    const createCtx1 = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: buildCreatePayload(user, { campaignId: campaign.id, courseId: 'hist1', classSectionId: 'd1', lecturerId: 'gv003' }),
    });
    await surveyAssignmentController.create(createCtx1);
    assert.equal(createCtx1.status, 200);
    const originalId = Number(createCtx1.body?.data?.id || 0);
    assert.ok(originalId > 0);

    const deleteCtx = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: { campaignId: campaign.id },
    });
    await surveyAssignmentController.deleteFiltered(deleteCtx);
    assert.equal(deleteCtx.status, 200);

    const createCtx2 = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: buildCreatePayload(user, { campaignId: campaign.id, courseId: 'hist1', classSectionId: 'd1', lecturerId: 'gv003' }),
    });
    await surveyAssignmentController.create(createCtx2);
    assert.equal(createCtx2.status, 200);

    const restoreCtx = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      params: { id: originalId },
    });
    await surveyAssignmentController.restore(restoreCtx);
    assert.equal(restoreCtx.status, 409);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: restore-filtered keeps transaction atomic when one conflict exists', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-restore-filtered');

  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const userA = await createUser(`${key}-a`);
  cleanup.push(() => destroyEntity(USER_UID, userA.id));
  const userB = await createUser(`${key}-b`);
  cleanup.push(() => destroyEntity(USER_UID, userB.id));
  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));

  try {
    const firstCreateCtx = buildCtx({
      tenantId: tenant.id,
      userId: userA.id,
      body: buildCreatePayload(userA, { campaignId: campaign.id, courseId: 'eco1', classSectionId: 'e1', lecturerId: 'gv004' }),
    });
    await surveyAssignmentController.create(firstCreateCtx);
    assert.equal(firstCreateCtx.status, 200);
    const deletedAssignmentId = Number(firstCreateCtx.body?.data?.id || 0);

    const secondCreateCtx = buildCtx({
      tenantId: tenant.id,
      userId: userA.id,
      body: buildCreatePayload(userB, { campaignId: campaign.id, courseId: 'eco2', classSectionId: 'e2', lecturerId: 'gv005' }),
    });
    await surveyAssignmentController.create(secondCreateCtx);
    assert.equal(secondCreateCtx.status, 200);
    const unaffectedDeletedId = Number(secondCreateCtx.body?.data?.id || 0);

    await app.db.query(SURVEY_ASSIGNMENT_UID).update({
      where: { id: deletedAssignmentId },
      data: { isDeleted: true, deletedAt: new Date().toISOString(), deletedBy: userA.id },
    });
    await app.db.query(SURVEY_ASSIGNMENT_UID).update({
      where: { id: unaffectedDeletedId },
      data: { isDeleted: true, deletedAt: new Date().toISOString(), deletedBy: userA.id },
    });

    const conflictCreateCtx = buildCtx({
      tenantId: tenant.id,
      userId: userA.id,
      body: buildCreatePayload(userA, { campaignId: campaign.id, courseId: 'eco1', classSectionId: 'e1', lecturerId: 'gv004' }),
    });
    await surveyAssignmentController.create(conflictCreateCtx);
    assert.equal(conflictCreateCtx.status, 200);

    const restoreFilteredCtx = buildCtx({
      tenantId: tenant.id,
      userId: userA.id,
      body: { campaignId: campaign.id },
    });
    await surveyAssignmentController.restoreFiltered(restoreFilteredCtx);
    assert.equal(restoreFilteredCtx.status, 409);

    const afterFirst = await app.db.query(SURVEY_ASSIGNMENT_UID).findOne({ where: { id: deletedAssignmentId }, select: ['id', 'isDeleted'] });
    const afterSecond = await app.db.query(SURVEY_ASSIGNMENT_UID).findOne({ where: { id: unaffectedDeletedId }, select: ['id', 'isDeleted'] });
    assert.equal(Boolean(afterFirst?.isDeleted), true);
    assert.equal(Boolean(afterSecond?.isDeleted), true);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: tenant isolation allows same business identity across tenants', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-tenant-isolation');

  const tenantA = await createTenant(`${key}-a`);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantA.id));
  const tenantB = await createTenant(`${key}-b`);
  cleanup.push(() => destroyEntity(TENANT_UID, tenantB.id));
  const user = await createUser(key);
  cleanup.push(() => destroyEntity(USER_UID, user.id));

  const templateA = await createSurveyTemplate(`${key}-a`, tenantA.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, templateA.id));
  const templateB = await createSurveyTemplate(`${key}-b`, tenantB.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, templateB.id));

  const campaignA = await createSurveyCampaign(`${key}-a`, tenantA.id, templateA.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaignA.id));
  const campaignB = await createSurveyCampaign(`${key}-b`, tenantB.id, templateB.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaignB.id));

  try {
    const payloadA = buildCreatePayload(user, {
      campaignId: campaignA.id,
      courseId: 'net1',
      classSectionId: 'f1',
      lecturerId: 'gv006',
    });
    const payloadB = buildCreatePayload(user, {
      campaignId: campaignB.id,
      courseId: 'net1',
      classSectionId: 'f1',
      lecturerId: 'gv006',
    });

    const ctxA = buildCtx({ tenantId: tenantA.id, userId: user.id, body: payloadA });
    const ctxB = buildCtx({ tenantId: tenantB.id, userId: user.id, body: payloadB });
    await surveyAssignmentController.create(ctxA);
    await surveyAssignmentController.create(ctxB);

    assert.equal(ctxA.status, 200);
    assert.equal(ctxB.status, 200);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: default Strapi write path keeps dedupeKey canonical on create/update', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-default-write');

  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const user = await createUser(key);
  cleanup.push(() => destroyEntity(USER_UID, user.id));
  const user2 = await createUser(`${key}-u2`);
  cleanup.push(() => destroyEntity(USER_UID, user2.id));
  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));

  try {
    const created = await app.db.query(SURVEY_ASSIGNMENT_UID).create({
      data: {
        tenant: tenant.id,
        survey_campaign: campaign.id,
        respondent: user.id,
        contextType: 'COURSE_LECTURER',
        courseId: ' ai201 ',
        classSectionId: ' g1 ',
        lecturerId: ' gv007 ',
        courseName: 'AI 201',
        lecturerName: 'Lecturer 7',
      },
      select: ['id', 'dedupeKey', 'courseId', 'classSectionId', 'lecturerId'],
      populate: {
        tenant: { select: ['id'] },
        survey_campaign: { select: ['id'] },
        respondent: { select: ['id'] },
      },
    });

    const identityCreated = identity.buildSurveyAssignmentBusinessIdentity({
      tenantId: tenant.id,
      campaignId: campaign.id,
      respondentId: user.id,
      contextType: 'COURSE_LECTURER',
      courseId: ' ai201 ',
      classSectionId: ' g1 ',
      lecturerId: ' gv007 ',
    });
    const expectedCreatedKey = identity.buildSurveyAssignmentDedupeKey(identityCreated);
    assert.equal(created?.dedupeKey, expectedCreatedKey);

    await app.db.query(SURVEY_ASSIGNMENT_UID).update({
      where: { id: created.id },
      data: {
        courseId: ' ai202 ',
        classSectionId: ' g2 ',
        lecturerId: ' gv008 ',
      },
    });

    const updated = await app.db.query(SURVEY_ASSIGNMENT_UID).findOne({
      where: { id: created.id },
      select: ['id', 'dedupeKey', 'courseId', 'classSectionId', 'lecturerId'],
    });

    const identityUpdated = identity.buildSurveyAssignmentBusinessIdentity({
      tenantId: tenant.id,
      campaignId: campaign.id,
      respondentId: user.id,
      contextType: 'COURSE_LECTURER',
      courseId: ' ai202 ',
      classSectionId: ' g2 ',
      lecturerId: ' gv008 ',
    });
    const expectedUpdatedKey = identity.buildSurveyAssignmentDedupeKey(identityUpdated);
    assert.equal(updated?.dedupeKey, expectedUpdatedKey);

    await app.db.query(SURVEY_ASSIGNMENT_UID).update({
      where: { id: created.id },
      data: {
        respondent: user2.id,
      },
    });

    const updatedRelation = await app.db.query(SURVEY_ASSIGNMENT_UID).findOne({
      where: { id: created.id },
      select: ['id', 'dedupeKey', 'courseId', 'classSectionId', 'lecturerId'],
      populate: {
        respondent: { select: ['id'] },
      },
    });

    const identityUpdatedRelation = identity.buildSurveyAssignmentBusinessIdentity({
      tenantId: tenant.id,
      campaignId: campaign.id,
      respondentId: user2.id,
      contextType: 'COURSE_LECTURER',
      courseId: updatedRelation?.courseId,
      classSectionId: updatedRelation?.classSectionId,
      lecturerId: updatedRelation?.lecturerId,
    });
    const expectedUpdatedRelationKey = identity.buildSurveyAssignmentDedupeKey(identityUpdatedRelation);
    assert.equal(updatedRelation?.dedupeKey, expectedUpdatedRelationKey);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: PostgreSQL rejects invalid active dedupe_key on update', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-db-reject-invalid-key');

  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const user = await createUser(key);
  cleanup.push(() => destroyEntity(USER_UID, user.id));
  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));

  try {
    const createCtx = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: buildCreatePayload(user, { campaignId: campaign.id, courseId: 'db1', classSectionId: 'h1', lecturerId: 'gv009' }),
    });
    await surveyAssignmentController.create(createCtx);
    assert.equal(createCtx.status, 200);
    const assignmentId = Number(createCtx.body?.data?.id || 0);
    assert.ok(assignmentId > 0);

    await assert.rejects(
      async () => app.db.connection('survey_assignments').where({ id: assignmentId }).update({ dedupe_key: 'invalid' }),
      (error) => String(error?.code || '') === '23514',
    );

    await assert.rejects(
      async () => app.db.connection('survey_assignments').where({ id: assignmentId }).update({ dedupe_key: null }),
      (error) => String(error?.code || '') === '23514',
    );
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: dedupe operations do not mutate existing response/answer history', async () => {
  const cleanup = [];
  const key = uniqueKey('sa-2b-response-safety');

  const tenant = await createTenant(key);
  cleanup.push(() => destroyEntity(TENANT_UID, tenant.id));
  const user = await createUser(key);
  cleanup.push(() => destroyEntity(USER_UID, user.id));
  const template = await createSurveyTemplate(key, tenant.id);
  cleanup.push(() => destroyEntity(SURVEY_TEMPLATE_UID, template.id));
  const campaign = await createSurveyCampaign(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_CAMPAIGN_UID, campaign.id));
  const section = await createSurveySection(key, tenant.id, template.id);
  cleanup.push(() => destroyEntity(SURVEY_SECTION_UID, section.id));
  const question = await createSurveyQuestion(key, tenant.id, section.id);
  cleanup.push(() => destroyEntity(SURVEY_QUESTION_UID, question.id));

  try {
    const createCtx = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: buildCreatePayload(user, { campaignId: campaign.id, courseId: 'safe1', classSectionId: 'i1', lecturerId: 'gv010' }),
    });
    await surveyAssignmentController.create(createCtx);
    assert.equal(createCtx.status, 200);
    const assignmentId = Number(createCtx.body?.data?.id || 0);

    const response = await app.db.query(SURVEY_RESPONSE_UID).create({
      data: {
        tenant: tenant.id,
        survey_assignment: assignmentId,
        responseStatus: 'SUBMITTED',
        submittedAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
        respondentSnapshot: {
          studentCode: user.username,
          fullName: user.fullName,
        },
      },
      select: ['id', 'responseStatus', 'submittedAt'],
    });
    cleanup.push(() => destroyEntity(SURVEY_RESPONSE_UID, response.id));

    const answer = await app.db.query(SURVEY_ANSWER_UID).create({
      data: {
        tenant: tenant.id,
        survey_response: response.id,
        survey_question: question.id,
        value: '5',
        text: 'Great lecturer',
      },
      select: ['id', 'value', 'text'],
    });
    cleanup.push(() => destroyEntity(SURVEY_ANSWER_UID, answer.id));

    const beforeResponse = await app.db.query(SURVEY_RESPONSE_UID).findOne({
      where: { id: response.id },
      select: ['id', 'responseStatus', 'submittedAt'],
    });
    const beforeAnswer = await app.db.query(SURVEY_ANSWER_UID).findOne({
      where: { id: answer.id },
      select: ['id', 'value', 'text'],
    });

    const duplicateCreateCtx = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: buildCreatePayload(user, { campaignId: campaign.id, courseId: 'safe1', classSectionId: 'i1', lecturerId: 'gv010' }),
    });
    await surveyAssignmentController.create(duplicateCreateCtx);
    assert.equal(duplicateCreateCtx.status, 409);

    const importBuffer = buildWorkbookBuffer([
      {
        studentCode: user.username,
        courseId: 'safe1',
        courseName: 'Safe Course',
        classSectionId: 'i1',
        lecturerId: 'gv010',
        lecturerName: 'Lecturer 10',
      },
    ]);
    const importCtx = buildCtx({
      tenantId: tenant.id,
      userId: user.id,
      body: { campaignId: campaign.id, contextType: 'COURSE_LECTURER' },
      files: { file: { buffer: importBuffer } },
    });
    await surveyCampaignController.importAssignments(importCtx);
    assert.equal(importCtx.status, 200);
    assert.equal(importCtx.body?.data?.created, 0);
    assert.equal(importCtx.body?.data?.skipped, 1);

    const afterResponse = await app.db.query(SURVEY_RESPONSE_UID).findOne({
      where: { id: response.id },
      select: ['id', 'responseStatus', 'submittedAt'],
    });
    const afterAnswer = await app.db.query(SURVEY_ANSWER_UID).findOne({
      where: { id: answer.id },
      select: ['id', 'value', 'text'],
    });

    assert.deepEqual(afterResponse, beforeResponse);
    assert.deepEqual(afterAnswer, beforeAnswer);
  } finally {
    for (const fn of cleanup.reverse()) await fn();
  }
});

test('phase2b acceptance: index and constraint remain valid after test run', async () => {
  const status = await fetchIndexAndConstraintStatus();
  assert.equal(status.indexValid, true);
  assert.equal(status.indexReady, true);
  assert.equal(status.constraintValidated, true);
});
