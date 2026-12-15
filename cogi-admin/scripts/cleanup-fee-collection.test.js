'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs } = require('./cleanup-fee-collection');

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
