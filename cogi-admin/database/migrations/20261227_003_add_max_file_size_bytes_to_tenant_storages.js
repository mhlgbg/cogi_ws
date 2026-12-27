async function hasTable(knex, tableName) {
  return knex.schema.hasTable(tableName);
}

async function hasColumn(knex, tableName, columnName) {
  return knex.schema.hasColumn(tableName, columnName);
}

module.exports = {
  async up(knex) {
    if (!await hasTable(knex, 'tenant_storages')) return;
    if (await hasColumn(knex, 'tenant_storages', 'max_file_size_bytes')) return;
    await knex.schema.alterTable('tenant_storages', (table) => {
      table.bigInteger('max_file_size_bytes').nullable();
    });
  },

  async down(knex) {
    if (!await hasTable(knex, 'tenant_storages')) return;
    if (!await hasColumn(knex, 'tenant_storages', 'max_file_size_bytes')) return;
    await knex.schema.alterTable('tenant_storages', (table) => {
      table.dropColumn('max_file_size_bytes');
    });
  },
};

