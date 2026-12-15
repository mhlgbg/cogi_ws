'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs } = require('./cleanup-tenant-classes');

test('defaults to dry-run with no tenant scope', () => {
  const args = parseArgs([]);
  assert.equal(args.dryRun, true);
  assert.equal(args.execute, false);
  assert.equal(args.tenantCode, '');
});

test('execute requires explicit confirmation values parsed separately', () => {
  const args = parseArgs([
    '--tenant-code=cogi',
    '--execute',
    '--confirm-tenant=cogi',
    '--confirm-database=cogi_fw5',
    '--confirm-backup-verified',
    '--target-env=production',
    '--allow-production',
  ]);
  assert.equal(args.tenantCode, 'cogi');
  assert.equal(args.confirmTenant, 'cogi');
  assert.equal(args.confirmDatabase, 'cogi_fw5');
  assert.equal(args.execute, true);
  assert.equal(args.backupConfirmed, true);
  assert.equal(args.targetEnv, 'production');
  assert.equal(args.allowProduction, true);
});

test('explicit dry-run overrides execute when passed last', () => {
  const args = parseArgs(['--tenant-code=cogi', '--execute', '--dry-run']);
  assert.equal(args.execute, false);
  assert.equal(args.dryRun, true);
});
