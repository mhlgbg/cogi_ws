'use strict';

async function addJsonColumn(knex, columnName) {
  const exists = await knex.schema.hasColumn('payments', columnName);
  if (exists) return;
  await knex.schema.alterTable('payments', (table) => table.json(columnName).nullable());
}

module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable('payments'))) return;
    await addJsonColumn(knex, 'edit_history');
    await addJsonColumn(knex, 'external_ref_aliases');
  },

  async down() {},
};
