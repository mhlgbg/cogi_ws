const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('monitoring derived expired state does not mutate attempts', () => {
  const service = fs.readFileSync(path.join(root, 'src/api/assessment-session/services/exam-distribution.ts'), 'utf8');
  assert.match(service, /displayStatus\s*=\s*'expired'/);
  assert.doesNotMatch(service, /ATTEMPT_UID\)\.update[\s\S]*displayStatus/);
  assert.match(service, /pendingGrant\?\.id && !isActiveInProgressAttempt\(latest,\s*now\)\)\s*displayStatus = 'retry_granted'/);
  assert.match(service, /needsAction:\s*canGrantRetry/);
});

test('retry grant is tenant scoped and concurrency locked', () => {
  const service = fs.readFileSync(path.join(root, 'src/api/assessment-session/services/exam-distribution.ts'), 'utf8');
  assert.match(service, /exam-retry-grant\.exam-retry-grant/);
  assert.match(service, /pg_advisory_xact_lock/);
  assert.match(service, /status:\s*'pending'/);
  const route = fs.readFileSync(path.join(root, 'src/api/assessment-session/routes/assessment-session.ts'), 'utf8');
  assert.match(route, /grant-retry[\s\S]*exam-campaign\.manage/);
});

test('new attempts use mode-specific source refs and preserve old attempts', () => {
  const learner = fs.readFileSync(path.join(root, 'src/api/assessment-session/services/learner-exam-session.ts'), 'utf8');
  assert.match(learner, /:attempt:\$\{examMode\}/);
  assert.match(learner, /examMode,\s*\n\s*examAttemptSequence/);
  assert.match(learner, /Cần được cán bộ cấp lượt thi chính thức mới/);
  assert.match(learner, /retryGrant\?\.id && !activeInProgress\)\s*participationStatus = 'retry_granted'/);
});
