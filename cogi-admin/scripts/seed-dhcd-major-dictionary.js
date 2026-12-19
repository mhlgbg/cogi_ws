'use strict';

const CONFIG_KEY = 'survey.analysis.dhcd.majorDictionary';
const TENANT_CONFIG_UID = 'api::tenant-config.tenant-config';
const TENANT_UID = 'api::tenant.tenant';

const INITIAL_MAJORS = [
  { code: '502', name: 'Bảo hộ lao động' },
  { code: '601', name: 'Công tác XH' },
  { code: '403', name: 'Kế toán' },
  { code: '801', name: 'Luật' },
  { code: '401', name: 'Quản trị kinh doanh' },
  { code: '404', name: 'Quản trị nhân lực' },
  { code: '402', name: 'Tài chính ngân hàng' },
  { code: '103', name: 'Xã hội học' },
  { code: '408', name: 'Quan hệ lao động và CĐ' },
  { code: '460', name: 'Khoa học cơ bản và Dữ liệu' },
  { code: '201', name: 'Ngôn ngữ anh' },
  { code: '106', name: 'Việt Nam học' },
  { code: '810', name: 'Du lịch' },
  { code: '101', name: 'Kinh tế' },
  { code: '480', name: 'Công nghệ và Kỹ thuật' },
  { code: '320', name: 'Truyền thông và Quan hệ công chúng' },
];

function log(message) {
  const timestamp = new Date().toISOString();
  console.log(`[dhcd-major-dictionary] ${timestamp} ${message}`);
}

async function main() {
  const startedAt = Date.now();
  let app = null;
  let exitCode = 0;

  log('Start seed script');
  try {
    log('Initializing Strapi context');
    const { createStrapi, compileStrapi } = require('@strapi/strapi');
    const appContext = await compileStrapi();
    log('Strapi context compiled');
    app = await createStrapi(appContext).load();
    log('Strapi loaded and database connection is ready');

    log('Finding tenant by code=dhcd');
    const tenant = await strapi.db.query(TENANT_UID).findOne({
      where: { code: { $eqi: 'dhcd' } },
      select: ['id', 'code', 'name'],
    });

    if (!tenant) {
      throw new Error('Tenant dhcd not found');
    }
    log(`Tenant found: id=${tenant.id}, code=${tenant.code}`);

    log(`Checking existing config by key=${CONFIG_KEY}`);
    const existing = await strapi.db.query(TENANT_CONFIG_UID).findOne({
      where: {
        $and: [
          { key: { $eq: CONFIG_KEY } },
          { tenant: { id: { $eq: tenant.id } } },
        ],
      },
      select: ['id', 'key', 'jsonContent'],
    });

    if (existing) {
      log(`Config already exists (id=${existing.id}), keep unchanged (idempotent)`);
      return;
    }

    log(`Creating new config with ${INITIAL_MAJORS.length} majors`);
    await strapi.db.query(TENANT_CONFIG_UID).create({
      data: {
        key: CONFIG_KEY,
        description: 'DHCD major dictionary',
        jsonContent: {
          version: 1,
          revision: 1,
          majors: INITIAL_MAJORS,
        },
        tenant: tenant.id,
      },
    });
    log(`Seed completed successfully for tenant=${tenant.code}`);
  } catch (error) {
    exitCode = 1;
    log(`Failed: ${error?.message || error}`);
    throw error;
  } finally {
    if (app) {
      try {
        log('Releasing Strapi resources');
        await app.destroy();
        log('Strapi resources released');
      } catch (destroyError) {
        exitCode = 1;
        log(`Failed to release resources: ${destroyError?.message || destroyError}`);
      }
    }

    const durationMs = Date.now() - startedAt;
    log(`Finish seed script (duration=${durationMs}ms, exitCode=${exitCode})`);
    process.exit(exitCode);
  }
}

main().catch(() => {
  // Error is already logged in main().
});
