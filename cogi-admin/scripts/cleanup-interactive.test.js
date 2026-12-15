'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  requestTenantCode,
  requestDestructiveConfirmation,
} = require('./cleanup-interactive');

test('interactive mode reads and normalizes one tenant code', async () => {
  const tenant = await requestTenantCode(async () => ' COGI ');
  assert.equal(tenant, 'cogi');
});

test('interactive mode rejects wildcard and multi-tenant scope', async () => {
  await assert.rejects(() => requestTenantCode(async () => '*'), /exactly one tenant/i);
  await assert.rejects(() => requestTenantCode(async () => 'cogi,vtf'), /exactly one tenant/i);
});

test('interactive confirmation requires backup, tenant and DELETE', async () => {
  const answers = ['YES', 'cogi', 'DELETE'];
  const result = await requestDestructiveConfirmation({
    tenantCode: 'cogi',
    databaseName: 'cogi_prod',
    prompt: async () => answers.shift(),
  });
  assert.equal(result.tenantCode, 'cogi');
  assert.equal(result.databaseName, 'cogi_prod');
  assert.equal(result.backupConfirmed, true);
  assert.equal(result.deleteConfirmed, true);
});

test('interactive confirmation stops on mismatched tenant', async () => {
  const answers = ['YES', 'vtf', 'DELETE'];
  await assert.rejects(
    () => requestDestructiveConfirmation({
      tenantCode: 'cogi',
      databaseName: 'cogi_prod',
      prompt: async () => answers.shift(),
    }),
    /không khớp/i,
  );
});
