'use strict';

async function hasTable(knex, tableName) {
  try {
    return await knex.schema.hasTable(tableName);
  } catch {
    return false;
  }
}

async function hasColumn(knex, tableName, columnName) {
  try {
    return await knex.schema.hasColumn(tableName, columnName);
  } catch {
    return false;
  }
}

module.exports = {
  async up(knex) {
    const client = String(knex?.client?.config?.client || '').toLowerCase();
    if (!client.includes('pg')) return;
    if (await hasTable(knex, 'bank_statement_transactions')) {
      if (await hasColumn(knex, 'bank_statement_transactions', 'transaction_key')) {
        await knex.raw('create unique index if not exists bank_statement_transactions_key_unique on bank_statement_transactions (transaction_key)');
      }
      if (await hasColumn(knex, 'bank_statement_transactions', 'external_ref_normalized')) {
        await knex.raw('create index if not exists bank_statement_transactions_external_ref_idx on bank_statement_transactions (external_ref_normalized)');
      }
    }
    if (await hasTable(knex, 'bank_statement_batches') && await hasColumn(knex, 'bank_statement_batches', 'code')) {
      await knex.raw('create unique index if not exists bank_statement_batches_code_unique on bank_statement_batches (code)');
    }
  },

  async down(knex) {
    const client = String(knex?.client?.config?.client || '').toLowerCase();
    if (!client.includes('pg')) return;
    await knex.raw('drop index if exists bank_statement_transactions_key_unique');
    await knex.raw('drop index if exists bank_statement_transactions_external_ref_idx');
    await knex.raw('drop index if exists bank_statement_batches_code_unique');
  },
};
