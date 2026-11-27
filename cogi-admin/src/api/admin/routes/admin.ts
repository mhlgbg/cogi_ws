export default {
  routes: [
    {
      method: 'GET',
      path: '/admin/invite-options',
      handler: 'admin.getInviteOptions',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.invite',
            },
          },
        ],
      },
    },
    {
      method: 'POST',
      path: '/admin/invite-user',
      handler: 'admin.inviteUser',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.invite',
            },
          },
        ],
      },
    },
    {
      method: 'GET',
      path: '/admin/tenant-users',
      handler: 'admin.listTenantUsers',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
    {
      method: 'POST',
      path: '/admin/tenant-users',
      handler: 'admin.createTenantUser',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
    {
      method: 'PATCH',
      path: '/admin/tenant-users/:userTenantId/roles',
      handler: 'admin.updateTenantUserRoles',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
    {
      method: 'PATCH',
      path: '/admin/tenant-users/:userTenantId/password',
      handler: 'admin.updateTenantUserPassword',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
    {
      method: 'PATCH',
      path: '/admin/tenant-users/:userTenantId/status',
      handler: 'admin.updateTenantUserStatus',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
    {
      method: 'GET',
      path: '/admin/user-duplicate-cleanup/scan',
      handler: 'admin.scanUserDuplicateCleanup',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'admin.userDuplicateCleanup.view',
            },
          },
        ],
      },
    },
    {
      method: 'POST',
      path: '/admin/user-duplicate-cleanup/cleanup-one',
      handler: 'admin.cleanupOneUserDuplicateGroup',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'admin.userDuplicateCleanup.cleanup',
            },
          },
        ],
      },
    },
    {
      method: 'POST',
      path: '/admin/user-duplicate-cleanup/cleanup-all',
      handler: 'admin.cleanupAllUserDuplicateGroups',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'admin.userDuplicateCleanup.cleanup',
            },
          },
        ],
      },
    },
    {
      method: 'POST',
      path: '/users/import',
      handler: 'admin.importUsers',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
    {
      method: 'POST',
      path: '/users/import-update-role',
      handler: 'admin.importUpdateRole',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
    {
      method: 'GET',
      path: '/users/import/:jobId',
      handler: 'admin.getImportUsersJob',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
    {
      method: 'POST',
      path: '/users/import/:jobId/cancel',
      handler: 'admin.cancelImportUsersJob',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              key: 'user.manage',
            },
          },
        ],
      },
    },
  ],
};
