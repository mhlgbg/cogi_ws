'use strict';

module.exports = {
  async up(knex) {
    const client = String(knex?.client?.config?.client || '').toLowerCase();
    if (!client.includes('pg')) return;
    if (await knex.schema.hasTable('bank_statement_transactions')) {
      await knex.raw('create unique index if not exists bank_statement_transactions_key_unique on bank_statement_transactions (transaction_key)');
      await knex.raw('create index if not exists bank_statement_transactions_external_ref_idx on bank_statement_transactions (external_ref_normalized)');
    }
    if (await knex.schema.hasTable('bank_statement_batches')) {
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
