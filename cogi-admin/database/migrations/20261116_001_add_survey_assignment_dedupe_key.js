async function hasTable(knex, tableName) {
  try {
    return await knex.schema.hasTable(tableName);
  } catch {
    return false;
  }
}

async function hasColumn(knex, tableName, columnName) {
  if (!(await hasTable(knex, tableName))) return false;

  try {
    return await knex.schema.hasColumn(tableName, columnName);
  } catch {
    return false;
  }
}

module.exports = {
  async up(knex) {
    if (!(await hasTable(knex, 'survey_assignments'))) return;
    if (await hasColumn(knex, 'survey_assignments', 'dedupe_key')) return;

    await knex.schema.alterTable('survey_assignments', (table) => {
      table.text('dedupe_key').nullable();
    });
  },

  async down(knex) {
    if (!(await hasTable(knex, 'survey_assignments'))) return;
    if (!(await hasColumn(knex, 'survey_assignments', 'dedupe_key'))) return;

    await knex.schema.alterTable('survey_assignments', (table) => {
      table.dropColumn('dedupe_key');
    });
  },
};
