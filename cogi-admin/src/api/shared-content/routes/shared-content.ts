const MANAGE_POLICY = {
  name: 'global::has-tenant-permission',
  config: { key: 'shared-content.manage' },
};

export default {
  routes: [
    { method: 'GET', path: '/shared-content', handler: 'shared-content.list', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'POST', path: '/shared-content', handler: 'shared-content.create', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'GET', path: '/shared-content/:id', handler: 'shared-content.detail', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'PUT', path: '/shared-content/:id', handler: 'shared-content.update', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'DELETE', path: '/shared-content/:id', handler: 'shared-content.remove', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'POST', path: '/shared-content/:id/publish', handler: 'shared-content.publish', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'POST', path: '/shared-content/:id/draft', handler: 'shared-content.draft', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'POST', path: '/shared-content/:id/copy', handler: 'shared-content.copy', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'GET', path: '/shared-content/:id/references', handler: 'shared-content.references', config: { auth: false, policies: [MANAGE_POLICY] } },
    { method: 'GET', path: '/public/shared-content/:type/:code', handler: 'shared-content.publicByCode', config: { auth: false } },
  ],
};
