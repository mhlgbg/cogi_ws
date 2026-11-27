const test = require('node:test');
const assert = require('node:assert/strict');

const {
  validateStatusTransition,
  isSnapshotComplete,
  buildAssessmentSessionSnapshot,
  ensureVersionIsEligibleForSession,
  relationsMatch,
  validateAssessmentSubjectMatch,
} = require('../src/utils/exam-session-workflow.js');

test('phase-1 status transition allows draft to ready only', () => {
  assert.equal(validateStatusTransition('draft', 'ready'), true);
  assert.equal(validateStatusTransition('draft', 'active'), false);
  assert.equal(validateStatusTransition('ready', 'ready'), false);
});

test('complete assessment snapshot must include section and question data', () => {
  const version = {
    id: 10,
    code: 'AV-1',
    title: 'Math test',
    version: 1,
    durationMinutes: 60,
    versionStatus: 'published',
    assessment: { id: 5 },
    sections: [
      {
        id: 100,
        code: 'SEC-1',
        title: 'Section 1',
        questions: [
          {
            id: 200,
            points: 10,
            question: {
              id: 300,
              code: 'Q1',
              questionText: 'What is 2 + 2?',
              correctAnswer: '4',
              type: 'single_choice',
              options: [{ label: 'A', value: 'A', isCorrect: false }, { label: 'B', value: 'B', isCorrect: true }],
            },
          },
        ],
      },
    ],
  };

  const assessment = { id: 5, code: 'A-5', name: 'Math assessment', subject: { id: 7 } };
  const subject = { id: 7, code: 'MATH', title: 'Mathematics' };
  const slot = { id: 11, code: 'SLOT-1', name: 'Slot 1', status: 'draft' };
  const campaign = { id: 21, code: 'CAMP-1', name: 'Campaign 1', status: 'draft' };

  const snapshot = buildAssessmentSessionSnapshot(version, { assessment, subject, slot, campaign });
  assert.equal(isSnapshotComplete(snapshot), true);
  assert.equal(snapshot.sections[0].questions[0].question.options.length, 2);
  assert.equal(snapshot.version.code, 'AV-1');
});

test('incomplete snapshot is rejected', () => {
  const snapshot = {
    assessment: { id: 5 },
    assessmentVersion: { id: 10 },
    subject: { id: 7 },
    campaign: { id: 21 },
    slot: { id: 11 },
    durationMinutes: 60,
    sections: [{ title: 'Missing questions', questions: [] }],
  };

  assert.equal(isSnapshotComplete(snapshot), false);
});

test('version eligibility checks subject and assessment linkage', () => {
  const version = {
    id: 10,
    durationMinutes: 60,
    versionStatus: 'published',
    assessment: { id: 5 },
  };

  const assessment = { id: 5, subject: { id: 7 } };
  const subject = { id: 7 };

  assert.doesNotThrow(() => ensureVersionIsEligibleForSession(version, assessment, subject));
  assert.throws(() => ensureVersionIsEligibleForSession(version, { id: 9, subject: { id: 8 } }, subject), /Assessment must belong to the selected subject/);
  assert.throws(() => ensureVersionIsEligibleForSession({ ...version, assessment: { id: 9 }, versionStatus: 'published' }, assessment, subject), /Assessment version must belong to the selected assessment/);
  assert.throws(() => ensureVersionIsEligibleForSession({ ...version, versionStatus: 'draft' }, assessment, subject), /publishable state/);
});

test('subject relation validation accepts numeric and documentId conventions', () => {
  assert.equal(relationsMatch({ id: 64 }, { id: 64 }), true);
  assert.equal(relationsMatch({ documentId: 'tdq06ug9nmsi4561lpmn1v1d' }, { documentId: 'tdq06ug9nmsi4561lpmn1v1d' }), true);
  assert.equal(relationsMatch({ id: 64 }, { id: 65 }), false);

  assert.deepEqual(
    validateAssessmentSubjectMatch(
      { id: 69, subject: { id: 64, documentId: 'tdq06ug9nmsi4561lpmn1v1d' } },
      { id: 64, documentId: 'tdq06ug9nmsi4561lpmn1v1d' },
    ),
    { valid: true, reason: null },
  );
  assert.equal(
    validateAssessmentSubjectMatch(
      { id: 69, subject: { id: 65 } },
      { id: 64 },
    ).valid,
    false,
  );
});
