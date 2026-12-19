'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseArgs,
  findKnownDependencies,
  deleteTenantScope,
} = require('./cleanup-fee-collection');

test('cleanup defaults to dry-run', () => {
  const args = parseArgs([]);
  assert.equal(args.execute, false);
  assert.equal(args.dryRun, true);
  assert.equal(args.targetEnv, 'local');
});

test('cleanup parses execute and explicit confirmations', () => {
  const args = parseArgs([
    '--execute',
    '--target-env=production',
    '--tenant=cogi',
    '--confirm-database=cogi_prod',
    '--confirm-scope=cogi',
    '--allow-production',
    '--confirm-backup-verified',
  ]);
  assert.equal(args.execute, true);
  assert.equal(args.dryRun, false);
  assert.equal(args.targetEnv, 'production');
  assert.equal(args.allowProduction, true);
  assert.deepEqual(args.tenants, ['cogi']);
  assert.equal(args.confirmDatabase, 'cogi_prod');
  assert.equal(args.confirmScope, 'cogi');
  assert.equal(args.backupConfirmed, true);
});

test('cleanup keeps each supplied tenant so main can reject multi-tenant execution', () => {
  const args = parseArgs(['--tenant=cogi,vtf']);
  assert.deepEqual(args.tenants, ['cogi', 'vtf']);
});

test('findKnownDependencies recognizes legacy fee link tables', async () => {
  const inboundByBase = {
    fee_sheets: [{ table_name: 'fee_sheets_tenant_lnk' }, { table_name: 'fee_sheet_classes_fee_sheet_lnk' }],
    fee_items: [{ table_name: 'fee_items_tenant_lnk' }, { table_name: 'fee_items_fee_sheet_class_lnk' }],
    payments: [{ table_name: 'payments_tenant_lnk' }],
    payment_allocations: [{ table_name: 'payment_allocations_tenant_lnk' }],
  };
  const client = {
    query: async (sql, params = []) => {
      if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
      if (sql.includes('referenced.relname = $1')) return { rows: inboundByBase[params[0]] || [] };
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
  };
  const unknown = await findKnownDependencies(client);
  assert.deepEqual(unknown, []);
});

test('findKnownDependencies still reports unknown inbound tables', async () => {
  const inboundByBase = {
    fee_sheets: [{ table_name: 'fee_sheets_tenant_lnk' }, { table_name: 'mystery_fee_sheet_link' }],
    fee_items: [],
    payments: [],
    payment_allocations: [],
  };
  const client = {
    query: async (sql, params = []) => {
      if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
      if (sql.includes('referenced.relname = $1')) return { rows: inboundByBase[params[0]] || [] };
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
  };
  const unknown = await findKnownDependencies(client);
  assert.deepEqual(unknown, [{ baseTable: 'fee_sheets', tableName: 'mystery_fee_sheet_link' }]);
});

test('deleteTenantScope execute path avoids multi-command prepared statements', async () => {
  const existingTables = new Set([
    'payment_allocations_fee_item_lnk',
    'payment_allocations_payment_lnk',
    'payment_allocations_tenant_lnk',
    'payments_learner_lnk',
    'payments_tenant_lnk',
    'fee_items_fee_sheet_lnk',
    'fee_items_learner_lnk',
    'fee_items_tenant_lnk',
    'fee_sheets_tenant_lnk',
    'fee_sheet_classes',
    'fee_sheet_classes_tenant_lnk',
    'fee_sheet_classes_fee_sheet_lnk',
    'fee_sheet_classes_class_lnk',
    'fee_items_fee_sheet_class_lnk',
  ]);
  const queries = [];
  const client = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (params.length && sql.includes(';')) {
        throw new Error('cannot insert multiple commands into a prepared statement');
      }
      if (sql.includes('to_regclass')) {
        return { rows: [{ exists: existingTables.has(params[0]) }] };
      }
      if (sql.includes('DELETE FROM payment_allocations pa')) return { rowCount: 11 };
      if (sql.includes('DELETE FROM payments p')) return { rowCount: 7 };
      if (sql.includes('DELETE FROM fee_items fi')) return { rowCount: 13 };
      if (sql.includes('DELETE FROM fee_sheets fs')) return { rowCount: 5 };
      if (sql.includes('DELETE FROM fee_sheet_classes fsc')) return { rowCount: 3 };
      return { rowCount: 0, rows: [] };
    },
  };

  const deleted = await deleteTenantScope(client, [1]);
  assert.deepEqual(deleted, {
    feeSheetsDeleted: 5,
    feeItemsDeleted: 13,
    paymentsDeleted: 7,
    allocationsDeleted: 11,
    legacyDeleted: 3,
  });
  assert.ok(queries.some((entry) => entry.sql.includes('CREATE TEMP TABLE target_legacy_fee_sheet_classes')));
  const legacyInsert = queries.find((entry) => entry.sql.includes('INSERT INTO target_legacy_fee_sheet_classes'));
  assert.ok(legacyInsert, 'Expected legacy insert query');
  assert.equal(legacyInsert.params.length, 1);
});
