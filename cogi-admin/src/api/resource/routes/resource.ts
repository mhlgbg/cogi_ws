const RESOURCE_MANAGE_POLICY = {
  name: 'global::has-tenant-permission',
  config: {
    key: 'resource.manage',
  },
};

export default {
  routes: [
    {
      method: 'GET',
      path: '/resources',
      handler: 'resource.list',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/resources',
      handler: 'resource.create',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'GET',
      path: '/resources/:id',
      handler: 'resource.detail',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'PUT',
      path: '/resources/:id',
      handler: 'resource.update',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'DELETE',
      path: '/resources/:id',
      handler: 'resource.remove',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/resources/:id/publish',
      handler: 'resource.publish',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/resources/:id/draft',
      handler: 'resource.draft',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'GET',
      path: '/public/resources',
      handler: 'resource.listPublic',
      config: {
        auth: false,
      },
    },
    {
      method: 'GET',
      path: '/public/resources/:slug',
      handler: 'resource.detailPublic',
      config: {
        auth: false,
      },
    },
  ],
};

