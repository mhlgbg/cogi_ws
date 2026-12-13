const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('official exam attempts persist scoring snapshot for grading', () => {
  const learner = fs.readFileSync(path.join(root, 'src/api/assessment-session/services/learner-exam-session.ts'), 'utf8');
  assert.match(learner, /function safeScoringSnapshot/);
  assert.match(learner, /scoringSnapshot = safeScoringSnapshot\(form\.snapshot\)/);
  assert.match(learner, /scoringSnapshot,\s*\n\s*progressState: null/);
});

test('session routes expose processing check and regrade pending endpoints', () => {
  const route = fs.readFileSync(path.join(root, 'src/api/assessment-session/routes/assessment-session.ts'), 'utf8');
  assert.match(route, /results\/processing-check/);
  assert.match(route, /assessment-session\.checkResultProcessing/);
  assert.match(route, /results\/regrade-pending/);
  assert.match(route, /assessment-session\.regradePendingResults/);
  assert.match(route, /results\/attempts\/:attemptId\/review/);
  assert.match(route, /assessment-session\.attemptReview/);
  assert.match(route, /results\/rescore-preview/);
  assert.match(route, /assessment-session\.previewResultRescore/);
  assert.match(route, /results\/rescore/);
  assert.match(route, /assessment-session\.executeResultRescore/);
});

test('result processing service supports diagnostics and idempotent regrade lock', () => {
  const service = fs.readFileSync(path.join(root, 'src/api/assessment-session/services/exam-distribution.ts'), 'utf8');
  assert.match(service, /inspectSessionResultProcessing/);
  assert.match(service, /regradeSessionPendingResults/);
  assert.match(service, /inspectSessionAttemptReview/);
  assert.match(service, /previewSessionResultRescore/);
  assert.match(service, /executeSessionResultRescore/);
  assert.match(service, /withAttemptLock/);
  assert.match(service, /missing_scoring_snapshot_recoverable/);
  assert.match(service, /grading_not_executed_or_failed/);
});

test('scoring service can recover exam scoring snapshot from locked assignment form', () => {
  const service = fs.readFileSync(path.join(root, 'src/api/assessment-scoring/services/assessment-scoring.ts'), 'utf8');
  assert.match(service, /resolveFallbackScoringSnapshotForExamAttempt/);
  assert.match(service, /SESSION_EXAM_ASSIGNMENT_UID/);
  assert.match(service, /buildScoringSnapshotFromSessionForm/);
  assert.match(service, /getAssessmentQuestionRefKeysFromAnswer/);
  assert.match(service, /getAssessmentQuestionRefKeysFromScore/);
  assert.match(service, /getAssessmentQuestionRefKeysFromSnapshotQuestion/);
  assert.match(service, /scoreAssessmentAttempt[\s\S]*getAssessmentQuestionRefKeysFromSnapshotQuestion/);
  assert.match(service, /previewAssessmentAttemptRescore/);
  assert.match(service, /canonicalJson\(leftDetail\) === canonicalJson\(rightDetail\)/);
  assert.match(service, /buildOptionIdentityRows/);
  assert.match(service, /normalizeSelectedOptionSet/);
  assert.doesNotMatch(service, /sameSelection\(selected,\s*correct\)/);
});
