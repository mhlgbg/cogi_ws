async function hasTable(knex, tableName) {
  return knex.schema.hasTable(tableName);
}

async function hasColumn(knex, tableName, columnName) {
  return knex.schema.hasColumn(tableName, columnName);
}

module.exports = {
  async up(knex) {
    if (!(await hasTable(knex, 'vote_categories'))) return;
    if (!(await hasColumn(knex, 'vote_categories', 'display_mode'))) {
      await knex.schema.alterTable('vote_categories', (table) => {
        table.string('display_mode', 32).notNullable().defaultTo('TEXT_LIST');
      });
    }

    await knex('vote_categories')
      .whereNull('display_mode')
      .update({ display_mode: 'TEXT_LIST' });
  },

  async down(knex) {
    if (!(await hasTable(knex, 'vote_categories'))) return;
    if (!(await hasColumn(knex, 'vote_categories', 'display_mode'))) return;
    await knex.schema.alterTable('vote_categories', (table) => {
      table.dropColumn('display_mode');
    });
  },
};
