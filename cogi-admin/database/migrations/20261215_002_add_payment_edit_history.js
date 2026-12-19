'use strict';

async function hasTable(knex, tableName) {
  try {
    return await knex.schema.hasTable(tableName);
  } catch {
    return false;
  }
}

async function addJsonColumn(knex, columnName) {
  let exists = false;
  try {
    exists = await knex.schema.hasColumn('payments', columnName);
  } catch {
    exists = false;
  }
  if (exists) return;
  await knex.schema.alterTable('payments', (table) => table.json(columnName).nullable());
}

module.exports = {
  async up(knex) {
    if (!(await hasTable(knex, 'payments'))) return;
    await addJsonColumn(knex, 'edit_history');
    await addJsonColumn(knex, 'external_ref_aliases');
  },

  async down() {},
};
