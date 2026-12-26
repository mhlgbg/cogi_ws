function isPostgres(knex) {
  const client = String(knex?.client?.config?.client || '').toLowerCase();
  return client.includes('pg') || client.includes('postgres');
}

async function hasTable(knex, tableName) {
  return knex.schema.hasTable(tableName);
}

async function hasColumn(knex, tableName, columnName) {
  return knex.schema.hasColumn(tableName, columnName);
}

module.exports = {
  async up(knex) {
    if (await hasTable(knex, 'storage_sync_jobs') && !await hasColumn(knex, 'storage_sync_jobs', 'sync_started_at')) {
      await knex.schema.alterTable('storage_sync_jobs', (table) => {
        table.timestamp('sync_started_at', { useTz: true }).nullable();
      });
    }

    if (isPostgres(knex)) {
      await knex.raw('create index if not exists storage_sync_jobs_sync_started_idx on storage_sync_jobs (sync_started_at, status)');
    }
  },

  async down(knex) {
    if (isPostgres(knex)) {
      await knex.raw('drop index if exists storage_sync_jobs_sync_started_idx');
    }
    if (await hasTable(knex, 'storage_sync_jobs') && await hasColumn(knex, 'storage_sync_jobs', 'sync_started_at')) {
      await knex.schema.alterTable('storage_sync_jobs', (table) => {
        table.dropColumn('sync_started_at');
      });
    }
  },
};
