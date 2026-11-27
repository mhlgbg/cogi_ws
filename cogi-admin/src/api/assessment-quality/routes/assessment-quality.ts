export default {
  routes: [
    {
      method: 'POST',
      path: '/assessment-versions/:id/quality-check',
      handler: 'assessment-quality.checkVersion',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['learning.assessment.manage', 'exam-campaign.manage', 'assessment-session.manage'] },
        }],
      },
    },
    {
      method: 'POST',
      path: '/session-exam-forms/:id/quality-check',
      handler: 'assessment-quality.checkForm',
      config: {
        auth: false,
        policies: [{
          name: 'global::has-tenant-permission',
          config: { keys: ['exam-campaign.manage', 'assessment-session.manage'] },
        }],
      },
    },
  ],
};
