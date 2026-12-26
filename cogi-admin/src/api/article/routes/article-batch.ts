export default {
  routes: [
    {
      method: 'POST',
      path: '/articles/batch-add-missing-covers',
      handler: 'article.addMissingCovers',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'article.manage',
            },
          },
        ],
      },
    },
  ],
};
