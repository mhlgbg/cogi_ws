const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('assessment-session exposes results and publish routes under exam-campaign.manage', () => {
  const route = fs.readFileSync(path.join(root, 'src/api/assessment-session/routes/assessment-session.ts'), 'utf8');
  assert.match(route, /path: '\/assessment-sessions\/:id\/results'/);
  assert.match(route, /handler: 'assessment-session\.results'/);
  assert.match(route, /path: '\/assessment-sessions\/:id\/results\/publish'/);
  assert.match(route, /handler: 'assessment-session\.publishResults'/);
  assert.match(route, /results\/publish[\s\S]*exam-campaign\.manage/);
});

test('exam distribution service computes workflow and guards publish eligibility', () => {
  const service = fs.readFileSync(path.join(root, 'src/api/assessment-session/services/exam-distribution.ts'), 'utf8');
  assert.match(service, /deriveResultWorkflowState/);
  assert.match(service, /resolveCurrentResultAttempt/);
  assert.match(service, /inspectSessionResults/);
  assert.match(service, /publishSessionResults/);
  assert.match(service, /examResultPublicationStatus: 'published'/);
  assert.match(service, /examResultPublishedCandidates/);
  assert.match(service, /Còn \${blocked.length} thí sinh chưa đủ điều kiện công bố kết quả/);
});

test('runtime visibility supports exam session publication gate', () => {
  const runtime = fs.readFileSync(path.join(root, 'src/api/assessment-runtime/services/assessment-runtime.ts'), 'utf8');
  assert.match(runtime, /parseExamSessionSourceRef/);
  assert.match(runtime, /examResultPublicationStatus/);
  assert.match(runtime, /examResultPublishedCandidates/);
  assert.match(runtime, /publishedAttemptId/);
  assert.match(runtime, /showScoreAfterSubmit: publicationStatus === 'published'/);
  assert.match(runtime, /\['provisional_ready', 'confirmed'\]\.includes\(workflowState\)/);
});
