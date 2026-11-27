export default {
  routes: [
    {
      method: 'GET',
      path: '/exam-campaigns',
      handler: 'exam-campaign.find',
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
      path: '/exam-campaigns/:id',
      handler: 'exam-campaign.findOne',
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
      path: '/exam-campaigns/:id/exam-distribution/check',
      handler: 'exam-campaign.checkExamDistribution',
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
      path: '/exam-campaigns/:id/exam-distribution/distribute',
      handler: 'exam-campaign.distributeExams',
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
      path: '/exam-campaigns/:id/exam-distribution/verify',
      handler: 'exam-campaign.verifyExamDistribution',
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
      path: '/exam-campaigns/:id/finalization/check',
      handler: 'exam-campaign.checkSessionFinalization',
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
      path: '/exam-campaigns/:id/finalize-preparation',
      handler: 'exam-campaign.finalizePreparedSessions',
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
      path: '/exam-campaigns/:id/open-exam/precheck',
      handler: 'exam-campaign.openExamPrecheck',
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
      path: '/exam-campaigns/:id/open-exam',
      handler: 'exam-campaign.openExams',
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
      path: '/exam-campaigns/:id/close-exam',
      handler: 'exam-campaign.closeExams',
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
      path: '/exam-campaigns',
      handler: 'exam-campaign.create',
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
      path: '/exam-campaigns/:id',
      handler: 'exam-campaign.update',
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
      path: '/exam-campaigns/:id',
      handler: 'exam-campaign.delete',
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
