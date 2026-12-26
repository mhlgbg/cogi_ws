'use strict';

const fixtures = require('./page-builder-sample-fixtures.json');

const PAGE_UID = 'api::page-builder-page.page-builder-page';
const TENANT_UID = 'api::tenant.tenant';

async function main() {
  const { createStrapi, compileStrapi } = require('@strapi/strapi');
  const appContext = await compileStrapi();
  const app = await createStrapi(appContext).load();
  app.log.level = 'error';

  try {
    const tenantCode = String(process.argv[2] || '').trim().toLowerCase();
    const tenants = await app.db.query(TENANT_UID).findMany({
      ...(tenantCode ? { where: { code: tenantCode } } : {}),
      select: ['id', 'code'],
    });

    for (const tenant of tenants || []) {
      for (const fixture of fixtures.pages || []) {
        const existing = await app.db.query(PAGE_UID).findOne({
          where: {
            tenant: { id: tenant.id },
            slug: fixture.slug,
            isDeleted: { $ne: true },
          },
          select: ['id', 'slug'],
        });
        if (existing?.id) {
          console.log(`Exists tenant=${tenant.code} slug=${fixture.slug}`);
          continue;
        }
        await app.db.query(PAGE_UID).create({
          data: {
            tenant: tenant.id,
            title: fixture.title,
            slug: fixture.slug,
            summary: fixture.summary,
            status: fixture.status,
            isHome: fixture.isHome,
            isTemplate: fixture.isTemplate,
            templateName: fixture.templateName || null,
            layout: fixture.layout,
            isDeleted: false,
          },
        });
        console.log(`Created tenant=${tenant.code} slug=${fixture.slug}`);
      }
    }

    await app.destroy();
    process.exit(0);
  } catch (error) {
    console.error('[seed-page-builder-samples] Failed:', error?.message || error);
    await app.destroy();
    process.exit(1);
  }
}

main();
