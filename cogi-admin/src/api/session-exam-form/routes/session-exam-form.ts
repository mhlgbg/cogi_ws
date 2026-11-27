export default {
  routes: [
    {
      method: 'GET',
      path: '/session-exam-forms',
      handler: 'session-exam-form.find',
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
      path: '/session-exam-forms',
      handler: 'session-exam-form.create',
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
      path: '/session-exam-forms/:id',
      handler: 'session-exam-form.delete',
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
