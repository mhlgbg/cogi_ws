'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const migration001 = require('../database/migrations/20261215_001_add_fee_payment_integrity_fields');
const migration002 = require('../database/migrations/20261215_002_add_payment_edit_history');
const migration003 = require('../database/migrations/20261215_003_add_bank_reconciliation_indexes');

function createMockKnex({ client = 'pg', tables = {} } = {}) {
  const tableMap = new Map(
    Object.entries(tables).map(([tableName, columns]) => [tableName, new Set(columns)]),
  );
  const rawSql = [];

  const knex = {
    client: { config: { client } },
    schema: {
      async hasTable(tableName) {
        return tableMap.has(tableName);
      },
      async hasColumn(tableName, columnName) {
        return tableMap.has(tableName) && tableMap.get(tableName).has(columnName);
      },
      async alterTable(tableName, callback) {
        if (!tableMap.has(tableName)) {
          tableMap.set(tableName, new Set());
        }
        const columns = tableMap.get(tableName);
        const tableBuilder = {
          string(columnName) {
            columns.add(columnName);
            return { nullable() {} };
          },
          integer(columnName) {
            columns.add(columnName);
            return { unsigned() { return { nullable() {} }; } };
          },
          json(columnName) {
            columns.add(columnName);
            return { nullable() {} };
          },
        };
        callback(tableBuilder);
      },
    },
    async raw(sql) {
      rawSql.push(sql);
      return { rows: [] };
    },
    _rawSql: rawSql,
    _tableMap: tableMap,
  };

  return knex;
}

test('migration 001 supports old payments schema without external_ref column', async () => {
  const knex = createMockKnex({
    tables: {
      payments: ['id', 'processing_status'],
      payments_tenant_lnk: ['payment_id', 'tenant_id'],
    },
  });

  await migration001.up(knex);

  const sqlText = knex._rawSql.join('\n');
  assert.doesNotMatch(sqlText, /coalesce\(external_ref/i);
  assert.match(sqlText, /payments_tenant_idempotency_unique/i);
});

test('migration 001 backfills normalized external_ref when source column exists', async () => {
  const knex = createMockKnex({
    tables: {
      payments: ['id', 'external_ref', 'processing_status'],
      payments_tenant_lnk: ['payment_id', 'tenant_id'],
    },
  });

  await migration001.up(knex);

  const sqlText = knex._rawSql.join('\n');
  assert.match(sqlText, /set external_ref_normalized = upper\(regexp_replace\(btrim\(coalesce\(external_ref, ''\)\)/i);
});

test('migration 002 is safe when payments table is absent', async () => {
  const knex = createMockKnex({ tables: {} });
  await migration002.up(knex);
  assert.equal(knex._rawSql.length, 0);
});

test('migration 003 skips missing bank tables and supports rerun', async () => {
  const knexNoTables = createMockKnex({ tables: {} });
  await migration003.up(knexNoTables);
  assert.equal(knexNoTables._rawSql.length, 0);

  const knex = createMockKnex({
    tables: {
      bank_statement_transactions: ['id', 'transaction_key'],
      bank_statement_batches: ['id', 'code'],
    },
  });
  await migration003.up(knex);
  await migration003.up(knex);
  const sqlText = knex._rawSql.join('\n');
  assert.match(sqlText, /bank_statement_transactions_key_unique/i);
  assert.doesNotMatch(sqlText, /bank_statement_transactions_external_ref_idx/i);
  assert.match(sqlText, /bank_statement_batches_code_unique/i);
});

