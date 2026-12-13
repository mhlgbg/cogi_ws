export default {
  routes: [
    {
      method: 'GET',
      path: '/assessment-sessions',
      handler: 'assessment-session.find',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/candidates/template',
      handler: 'assessment-session.downloadCandidateTemplate',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/candidates/import/preview',
      handler: 'assessment-session.previewCandidateImport',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/candidates/import/confirm',
      handler: 'assessment-session.confirmCandidateImport',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id',
      handler: 'assessment-session.findOne',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions',
      handler: 'assessment-session.create',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'PUT',
      path: '/assessment-sessions/:id',
      handler: 'assessment-session.update',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/exam-forms',
      handler: 'assessment-session.listExamForms',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/check-exam-forms',
      handler: 'assessment-session.checkExamForms',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/finalize-exam-forms',
      handler: 'assessment-session.finalizeExamForms',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/exam-forms/apply/preview',
      handler: 'assessment-session.previewApplyExamForms',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/exam-forms/apply/confirm',
      handler: 'assessment-session.confirmApplyExamForms',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/candidates',
      handler: 'assessment-session.listCandidates',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/candidates/template',
      handler: 'assessment-session.downloadCandidateTemplate',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/candidates/import/preview',
      handler: 'assessment-session.previewCandidateImport',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/candidates/import/confirm',
      handler: 'assessment-session.confirmCandidateImport',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/candidates',
      handler: 'assessment-session.addCandidateManual',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/candidates/lookup-learner',
      handler: 'assessment-session.lookupCandidateLearner',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'DELETE',
      path: '/assessment-sessions/:id/candidates/:candidateId',
      handler: 'assessment-session.removeCandidate',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/exam-distribution/check',
      handler: 'assessment-session.checkExamDistribution',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/distribute-exams',
      handler: 'assessment-session.distributeExamForms',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/exam-distribution/verify',
      handler: 'assessment-session.verifyExamDistribution',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/finalization/check',
      handler: 'assessment-session.checkSessionFinalization',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/finalize-preparation',
      handler: 'assessment-session.finalizePreparedSession',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage'] },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/monitoring',
      handler: 'assessment-session.monitoring',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/grant-retry',
      handler: 'assessment-session.grantRetry',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/open-precheck',
      handler: 'assessment-session.openExamPrecheck',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/open-exam',
      handler: 'assessment-session.openExam',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/close-exam',
      handler: 'assessment-session.closeExam',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/results',
      handler: 'assessment-session.results',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/results/publish',
      handler: 'assessment-session.publishResults',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/results/processing-check',
      handler: 'assessment-session.checkResultProcessing',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/results/regrade-pending',
      handler: 'assessment-session.regradePendingResults',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'GET',
      path: '/assessment-sessions/:id/results/attempts/:attemptId/review',
      handler: 'assessment-session.attemptReview',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/results/rescore-preview',
      handler: 'assessment-session.previewResultRescore',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/results/rescore',
      handler: 'assessment-session.executeResultRescore',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-campaign.manage' },
        }],
      },
    },
    {
      method: 'GET',
      path: '/learner/exam-sessions',
      handler: 'assessment-session.listLearnerSessions',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-registration.self' },
        }],
      },
    },
    {
      method: 'GET',
      path: '/learner/exam-sessions/:id',
      handler: 'assessment-session.getLearnerSession',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-registration.self' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/learner/exam-sessions/:id/enter',
      handler: 'assessment-session.enterLearnerSession',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { key: 'exam-registration.self' },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/clone',
      handler: 'assessment-session.clone',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/assessment-sessions/:id/mark-ready',
      handler: 'assessment-session.markReady',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'DELETE',
      path: '/assessment-sessions/:id',
      handler: 'assessment-session.delete',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'exam-slot.manage', 'assessment-session.manage'] },
        }],
      },
    },
  ],
};
