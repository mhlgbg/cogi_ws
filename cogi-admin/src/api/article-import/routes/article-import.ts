export default {
  routes: [
    {
      method: 'POST',
      path: '/article-import/preview',
      handler: 'article-import.preview',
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
