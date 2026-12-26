const RESOURCE_MANAGE_POLICY = {
  name: 'global::has-tenant-permission',
  config: {
    key: 'resource.manage',
  },
};

export default {
  routes: [
    {
      method: 'POST',
      path: '/resource-import/url/preview',
      handler: 'resource-import.previewUrl',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/resource-import/list/preview',
      handler: 'resource-import.previewList',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/resource-import/execute',
      handler: 'resource-import.execute',
      config: {
        auth: false,
        policies: [RESOURCE_MANAGE_POLICY],
      },
    },
  ],
};

