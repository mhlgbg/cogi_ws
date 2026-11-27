const path = require('path');
const fs = require('fs');
const vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('crypto');
const ts = require('typescript');

const backfill = require('./backfill-survey-assignment-dedupe-key');
const protection = require('./manage-survey-assignment-dedupe-protection');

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

const identityModulePath = path.resolve(__dirname, '..', 'src', 'api', 'survey-assignment', 'services', 'assignment-identity.ts');
const identity = loadTsModule(identityModulePath);

function toPlain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('normalizes identity consistently for null/blank/case/whitespace', () => {
  const contextType = identity.normalizeSurveyAssignmentContextType('  course_lecturer ');
  assert.equal(contextType, 'COURSE_LECTURER');

  const normalized = identity.buildSurveyAssignmentBusinessIdentity({
    tenantId: 7,
    campaignId: 15,
    respondentId: 33,
    contextType,
    courseId: '  cs101 ',
    classSectionId: null,
    lecturerId: ' gv-01 ',
  });

  assert.deepEqual(toPlain(normalized), {
    tenantId: 7,
    campaignId: 15,
    respondentId: 33,
    contextType: 'COURSE_LECTURER',
    courseId: 'CS101',
    classSectionId: '',
    lecturerId: 'GV-01',
  });
});

test('builds canonical array and SHA-256 from ordered JSON array', () => {
  const baseIdentity = identity.buildSurveyAssignmentBusinessIdentity({
    tenantId: '12',
    campaignId: 5,
    respondentId: 44,
    contextType: 'GRADUATION_EXIT',
    courseId: '  ',
    classSectionId: ' c01 ',
    lecturerId: '  gv02  ',
  });

  const canonical = identity.toSurveyAssignmentCanonicalIdentityArray(baseIdentity);
  assert.deepEqual(toPlain(canonical), ['12', '5', '44', 'GRADUATION_EXIT', '', 'C01', 'GV02']);

  const expectedHash = createHash('sha256')
    .update(JSON.stringify(canonical), 'utf8')
    .digest('hex');

  assert.equal(identity.buildSurveyAssignmentDedupeKey(baseIdentity), expectedHash);
});

test('keeps special characters stable after uppercase normalization', () => {
  const special = identity.buildSurveyAssignmentBusinessIdentity({
    tenantId: 1,
    campaignId: 9,
    respondentId: 99,
    contextType: 'COURSE_LECTURER',
    courseId: 'môn-đặc-biệt',
    classSectionId: ' lớp_1 ',
    lecturerId: ' gv#á ',
  });

  assert.equal(special.courseId, 'MÔN-ĐẶC-BIỆT');
  assert.equal(special.classSectionId, 'LỚP_1');
  assert.equal(special.lecturerId, 'GV#Á');
});

test('backfill dedupe algorithm matches TypeScript helper output', () => {
  const helperIdentity = identity.buildSurveyAssignmentBusinessIdentity({
    tenantId: 3,
    campaignId: 11,
    respondentId: 22,
    contextType: 'COURSE_LECTURER',
    courseId: 'abc',
    classSectionId: 'x-1',
    lecturerId: 'gv09',
  });

  const helperHash = identity.buildSurveyAssignmentDedupeKey(helperIdentity);
  const backfillHash = backfill.buildDedupeKey({
    tenantId: String(helperIdentity.tenantId),
    campaignId: helperIdentity.campaignId,
    respondentId: helperIdentity.respondentId,
    contextType: helperIdentity.contextType,
    courseId: helperIdentity.courseId,
    classSectionId: helperIdentity.classSectionId,
    lecturerId: helperIdentity.lecturerId,
  });

  assert.equal(backfillHash, helperHash);
});

test('classifyRow detects abnormal link counts and skips updates', () => {
  const abnormal = backfill.classifyRow({
    tenant_count: 2,
    campaign_count: 1,
    respondent_count: 0,
    context_type: 'COURSE_LECTURER',
    course_id: 'A',
    class_section_id: 'B',
    lecturer_id: 'C',
  });

  assert.equal(abnormal.ok, false);
  assert.deepEqual(
    abnormal.issues,
    [
      'tenant_link_count_not_1',
      'respondent_link_count_not_1',
      'invalid_campaign_link_value',
      'invalid_respondent_link_value',
      'invalid_tenant_link_value',
    ],
  );
});

test('classifyRow rejects invalid link values even when counts look valid', () => {
  const invalidValues = backfill.classifyRow({
    tenant_count: 1,
    tenant_id: '',
    campaign_count: 1,
    campaign_id: 'NaN',
    respondent_count: 1,
    respondent_id: 0,
    context_type: 'COURSE_LECTURER',
    course_id: 'C1',
    class_section_id: 'S1',
    lecturer_id: 'L1',
  });

  assert.equal(invalidValues.ok, false);
  assert.deepEqual(
    invalidValues.issues,
    ['invalid_campaign_link_value', 'invalid_respondent_link_value', 'invalid_tenant_link_value'],
  );
});

test('detects dedupe unique violation by index name and postgres code', () => {
  assert.equal(
    identity.isSurveyAssignmentDedupeUniqueViolation({
      code: '23505',
      constraint: 'ux_survey_assignments_active_dedupe_key',
    }),
    true,
  );

  assert.equal(
    identity.isSurveyAssignmentDedupeUniqueViolation({
      code: '23505',
      message: 'duplicate key value violates unique constraint "ux_survey_assignments_active_dedupe_key"',
    }),
    true,
  );

  assert.equal(
    identity.isSurveyAssignmentDedupeUniqueViolation({
      code: '23505',
      message: 'duplicate key value violates unique constraint "other_unique"',
    }),
    false,
  );

  assert.equal(
    identity.isSurveyAssignmentDedupeUniqueViolation({
      code: '22001',
      constraint: 'ux_survey_assignments_active_dedupe_key',
    }),
    false,
  );
});

test('blocks index creation when precheck has invalid active rows', () => {
  const blocked = protection.hasBlockingIssues({
    activeMissingDedupeKey: 1,
    activeEmptyDedupeKey: 0,
    activeInvalidFormatDedupeKey: 0,
    activeDuplicateGroups: 0,
  });

  assert.equal(blocked, true);

  const clear = protection.hasBlockingIssues({
    activeMissingDedupeKey: 0,
    activeEmptyDedupeKey: 0,
    activeInvalidFormatDedupeKey: 0,
    activeDuplicateGroups: 0,
  });

  assert.equal(clear, false);
});
