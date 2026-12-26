const PAGE_BUILDER_MANAGE_POLICY = {
  name: 'global::has-tenant-permission',
  config: {
    key: 'page-builder.manage',
  },
};

export default {
  routes: [
    {
      method: 'GET',
      path: '/page-builder/templates',
      handler: 'page-builder-page.listTemplates',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/page-builder/templates',
      handler: 'page-builder-page.createTemplate',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'GET',
      path: '/page-builder/pages',
      handler: 'page-builder-page.list',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/page-builder/pages',
      handler: 'page-builder-page.create',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'GET',
      path: '/page-builder/pages/:id',
      handler: 'page-builder-page.detail',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'PUT',
      path: '/page-builder/pages/:id',
      handler: 'page-builder-page.update',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'DELETE',
      path: '/page-builder/pages/:id',
      handler: 'page-builder-page.remove',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/page-builder/pages/:id/publish',
      handler: 'page-builder-page.publish',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/page-builder/pages/:id/draft',
      handler: 'page-builder-page.draft',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/page-builder/pages/:id/copy',
      handler: 'page-builder-page.copy',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'POST',
      path: '/page-builder/pages/:id/template',
      handler: 'page-builder-page.markTemplate',
      config: {
        auth: false,
        policies: [PAGE_BUILDER_MANAGE_POLICY],
      },
    },
    {
      method: 'GET',
      path: '/public/page-builder/pages/home',
      handler: 'page-builder-page.publicHome',
      config: {
        auth: false,
      },
    },
    {
      method: 'GET',
      path: '/public/page-builder/pages/:slug',
      handler: 'page-builder-page.publicBySlug',
      config: {
        auth: false,
      },
    },
  ],
};
