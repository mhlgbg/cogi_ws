'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseArgs,
  ensureSupportedSchema,
  listTenantClassIds,
  deleteTenantClasses,
} = require('./cleanup-tenant-classes');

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

test('ensureSupportedSchema fails fast when required columns are missing', async () => {
  const tableColumns = {
    classes: ['id', 'name'],
    classes_tenant_lnk: ['class_id'],
  };
  const client = {
    query: async (sql, params = []) => {
      if (sql.includes('to_regclass')) {
        return { rows: [{ exists: Boolean(tableColumns[params[0]]) }] };
      }
      if (sql.includes('information_schema.columns')) {
        const columns = tableColumns[params[0]] || [];
        return { rows: columns.map((column_name) => ({ column_name })) };
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
  };

  await assert.rejects(
    () => ensureSupportedSchema(client),
    /classes_tenant_lnk.*tenant_id/i,
  );
});

test('listTenantClassIds adapts when class_code does not exist in legacy schema', async () => {
  const tableColumns = {
    classes: ['id', 'name', 'class_status', 'subject_code'],
  };
  let finalQuery = '';
  const client = {
    query: async (sql, params = []) => {
      if (sql.includes('to_regclass')) {
        return { rows: [{ exists: true }] };
      }
      if (sql.includes('information_schema.columns')) {
        const columns = tableColumns[params[0]] || [];
        return { rows: columns.map((column_name) => ({ column_name })) };
      }
      if (sql.includes('SELECT DISTINCT')) {
        finalQuery = sql;
        return { rows: [{ id: 1, name: 'Lop A', class_status: 'active', subject_code: 'MATH' }] };
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
  };

  const classes = await listTenantClassIds(client, 1);
  assert.equal(classes.length, 1);
  assert.equal(classes[0].name, 'Lop A');
  assert.match(finalQuery, /class_status/);
  assert.doesNotMatch(finalQuery, /class_code/);
});

test('deleteTenantClasses execute path rolls back on delete failure', async () => {
  const queries = [];
  const plan = {
    tenant: { id: 1 },
    ids: {
      classIds: [101],
      enrollmentIds: [201],
      sessionIds: [301],
      attendanceIds: [401],
      teacherAssignmentIds: [501],
    },
  };
  const client = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (params.length && sql.includes(';')) {
        throw new Error('cannot insert multiple commands into a prepared statement');
      }
      if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
      if (sql.includes('DELETE FROM "enrollments"')) throw new Error('forced-delete-error');
      return { rowCount: 1, rows: [] };
    },
  };
  const buildPlanFn = async () => ({
    blockers: [],
    ids: {
      classIds: [101],
      enrollmentIds: [201],
      sessionIds: [301],
      attendanceIds: [401],
      teacherAssignmentIds: [501],
    },
  });

  await assert.rejects(
    () => deleteTenantClasses(client, plan, { buildPlanFn }),
    /forced-delete-error/i,
  );
  assert.ok(queries.some((entry) => entry.sql === 'BEGIN'));
  assert.ok(queries.some((entry) => entry.sql === 'ROLLBACK'));
  assert.ok(!queries.some((entry) => entry.sql === 'COMMIT'));
});
