'use strict';

async function main() {
  const { createStrapi, compileStrapi } = require('@strapi/strapi');
  const appContext = await compileStrapi();
  const app = await createStrapi(appContext).load();
  app.log.level = 'error';

  try {
    const groupUid = 'api::feature-group.feature-group';
    const featureUid = 'api::feature.feature';
    const roleFeatureUid = 'api::role-feature.role-feature';
    const tenantFeatureUid = 'api::tenant-feature.tenant-feature';
    const tenantUid = 'api::tenant.tenant';
    const roleUid = 'plugin::users-permissions.role';

    let group = await app.db.query(groupUid).findOne({ where: { code: 'content' }, select: ['id'] });
    if (!group?.id) {
      group = await app.db.query(groupUid).create({
        data: { name: 'Content', code: 'content', order: 12, icon: 'cilDescription' },
        select: ['id'],
      });
    }

    let feature = await app.db.query(featureUid).findOne({ where: { key: 'page-builder.manage' }, select: ['id'] });
    if (!feature?.id) {
      feature = await app.db.query(featureUid).create({
        data: {
          name: 'Page Builder Manage',
          key: 'page-builder.manage',
          group: group.id,
          order: 10,
          description: 'Manage tenant Page Builder pages and templates',
          path: '/page-builder/pages',
          isEnabled: true,
        },
        select: ['id'],
      });
    } else {
      await app.db.query(featureUid).update({
        where: { id: feature.id },
        data: {
          name: 'Page Builder Manage',
          group: group.id,
          order: 10,
          description: 'Manage tenant Page Builder pages and templates',
          path: '/page-builder/pages',
        },
      });
    }

    const role = await app.db.query(roleUid).findOne({
      where: { type: 'authenticated' },
      select: ['id'],
    });
    if (role?.id) {
      const roleFeature = await app.db.query(roleFeatureUid).findOne({
        where: { role: role.id, feature: feature.id },
        select: ['id'],
      });
      if (!roleFeature?.id) {
        await app.db.query(roleFeatureUid).create({
          data: { role: role.id, feature: feature.id },
        });
      }
    }

    const tenants = await app.db.query(tenantUid).findMany({ select: ['id', 'code'] });
    for (const tenant of tenants || []) {
      const tenantFeature = await app.db.query(tenantFeatureUid).findOne({
        where: { tenant: tenant.id, feature: feature.id },
        select: ['id'],
      });
      if (!tenantFeature?.id) {
        await app.db.query(tenantFeatureUid).create({
          data: { tenant: tenant.id, feature: feature.id, isEnabled: true },
        });
      }
    }

    console.log(`Seeded page-builder.manage for ${tenants?.length || 0} tenant(s).`);
    await app.destroy();
    process.exit(0);
  } catch (error) {
    console.error('[seed-page-builder-feature] Failed:', error?.message || error);
    await app.destroy();
    process.exit(1);
  }
}

main();
