async function hasTable(knex, tableName) {
  return knex.schema.hasTable(tableName);
}

async function hasColumn(knex, tableName, columnName) {
  return knex.schema.hasColumn(tableName, columnName);
}

module.exports = {
  async up(knex) {
    if (!await hasTable(knex, 'storage_resource_groups')) return;
    if (!await hasColumn(knex, 'storage_resource_groups', 'sync_worker_enabled')) {
      await knex.schema.alterTable('storage_resource_groups', (table) => {
        table.boolean('sync_worker_enabled').nullable();
      });
    }
  },

  async down(knex) {
    if (!await hasTable(knex, 'storage_resource_groups')) return;
    if (await hasColumn(knex, 'storage_resource_groups', 'sync_worker_enabled')) {
      await knex.schema.alterTable('storage_resource_groups', (table) => {
        table.dropColumn('sync_worker_enabled');
      });
    }
  },
};
