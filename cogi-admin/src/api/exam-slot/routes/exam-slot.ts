export default {
  routes: [
    {
      method: 'GET',
      path: '/exam-slots',
      handler: 'exam-slot.find',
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
      path: '/exam-slots/:id',
      handler: 'exam-slot.findOne',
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
      path: '/exam-slots',
      handler: 'exam-slot.create',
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
      path: '/exam-slots/:id',
      handler: 'exam-slot.update',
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
      path: '/exam-slots/:id',
      handler: 'exam-slot.delete',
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
