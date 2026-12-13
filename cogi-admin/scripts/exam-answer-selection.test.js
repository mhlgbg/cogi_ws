const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const frontendRoot = path.resolve(root, '..', 'cogi-framework');

test('runner option click remains writable and uses stable option ids', () => {
  const renderer = fs.readFileSync(
    path.join(frontendRoot, 'src/modules/assessments/components/QuestionRenderer.jsx'),
    'utf8',
  );
  const option = fs.readFileSync(
    path.join(frontendRoot, 'src/modules/assessments/components/AnswerOptionRenderer.jsx'),
    'utf8',
  );
  assert.match(renderer, /onChange\(\{ selectedOptionIds: \[optionId\] \}\)/);
  assert.match(option, /onClick=\{handleSelect\}/);
  assert.doesNotMatch(option, /if \(disabled\) return[\s\S]*event\.preventDefault/);
});

test('answer save reports idle, saving, saved, and error states', () => {
  const runner = fs.readFileSync(
    path.join(frontendRoot, 'src/modules/assessments/components/RunnerQuestion.jsx'),
    'utf8',
  );
  assert.match(runner, /hasExistingAnswer \? 'saved' : 'idle'/);
  assert.match(runner, /Chưa lưu/);
  assert.match(runner, /Đang lưu\.\.\./);
  assert.match(runner, /Lỗi lưu/);
});

test('runtime progress and submission resolve answer refs by numeric or document id', () => {
  const runtime = fs.readFileSync(
    path.join(root, 'src/api/assessment-runtime/services/assessment-runtime.ts'),
    'utf8',
  );
  assert.match(runtime, /getAnswerQuestionRefs/);
  assert.match(runtime, /findAnswerForSnapshotQuestion/);
  assert.match(runtime, /item\?\.id \|\| item\?\.assessmentQuestionDocumentId \|\| item\?\.documentId/);
  assert.match(runtime, /selected option does not belong to this question/);
});

test('save answer updates existing row and rejects out-of-snapshot options', () => {
  const runtime = fs.readFileSync(
    path.join(root, 'src/api/assessment-runtime/services/assessment-runtime.ts'),
    'utf8',
  );
  assert.match(runtime, /if \(existing\?\.id\)/);
  assert.match(runtime, /ASSESSMENT_ANSWER_UID\)\.update/);
  assert.match(runtime, /ASSESSMENT_ANSWER_UID\)\.create/);
  assert.match(runtime, /ensureAttemptAccess\(attempt, context\)/);
  assert.match(runtime, /ensureWritableAttempt\(attempt\)/);
  assert.match(runtime, /resolveSnapshotQuestionRef/);
  assert.match(runtime, /snapshotQuestion\?\.question\?\.id/);
  assert.match(runtime, /assessmentQuestion is missing from attempt snapshot/);
  assert.match(runtime, /question is missing from attempt snapshot/);
});

test('attempt ownership accepts numeric user id and document id', () => {
  const runtime = fs.readFileSync(
    path.join(root, 'src/api/assessment-runtime/services/assessment-runtime.ts'),
    'utf8',
  );
  assert.match(runtime, /normalizeDbId\(attempt\?\.user\)/);
  assert.match(runtime, /normalizeDbId\(attempt\?\.learner\?\.user\)/);
  assert.match(runtime, /attemptUserRefs\.includes\(authUserId\)/);
  assert.match(runtime, /learnerUserRefs\.includes\(authUserId\)/);
});

test('authenticated runner does not reuse stale public access token', () => {
  const runner = fs.readFileSync(
    path.join(path.resolve(root, '..', 'cogi-framework'), 'src/modules/assessments/pages/AssessmentRunnerPage.jsx'),
    'utf8',
  );
  assert.match(runner, /authenticatedJwt/);
  assert.match(runner, /getItem\('authJwt'\)/);
});
