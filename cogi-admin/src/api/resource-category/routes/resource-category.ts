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
      path: '/resource-categories',
      handler: 'resource-category.list',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/resource-categories',
      handler: 'resource-category.create',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'GET',
      path: '/resource-categories/tree',
      handler: 'resource-category.listTree',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'PUT',
      path: '/resource-categories/:id',
      handler: 'resource-category.update',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'DELETE',
      path: '/resource-categories/:id',
      handler: 'resource-category.remove',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/resource-categories/reorder',
      handler: 'resource-category.reorder',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'GET',
      path: '/public/resource-categories',
      handler: 'resource-category.listPublic',
      config: {
        auth: false,
      },
    },
  ],
};

