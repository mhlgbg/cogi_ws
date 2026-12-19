'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { Client } = require('pg');
const {
  hasInteractiveTerminal,
  requestTenantCode,
  requestDestructiveConfirmation,
} = require('./cleanup-interactive');

const ENV_PATH = path.resolve(__dirname, '..', '.env');

function parseDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const output = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    output[key] = value.replace(/^(['"])(.*)\1$/, '$2');
  }
  return output;
}

function toText(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function parseArgs(rawArgs) {
  const args = {
    execute: false,
    dryRun: true,
    targetEnv: 'local',
    allowProduction: false,
    tenants: [],
    confirmDatabase: '',
    confirmScope: '',
    backupDir: '',
    backupConfirmed: false,
  };

  for (const rawArg of rawArgs) {
    if (rawArg === '--execute') {
      args.execute = true;
      args.dryRun = false;
    } else if (rawArg === '--dry-run') {
      args.execute = false;
      args.dryRun = true;
    } else if (rawArg === '--allow-production') {
      args.allowProduction = true;
    } else if (rawArg.startsWith('--target-env=')) {
      args.targetEnv = rawArg.slice('--target-env='.length).trim().toLowerCase();
    } else if (rawArg.startsWith('--tenant=')) {
      args.tenants.push(...rawArg.slice('--tenant='.length).split(',').map((value) => value.trim().toLowerCase()).filter(Boolean));
    } else if (rawArg.startsWith('--confirm-database=')) {
      args.confirmDatabase = rawArg.slice('--confirm-database='.length).trim();
    } else if (rawArg.startsWith('--confirm-scope=')) {
      args.confirmScope = rawArg.slice('--confirm-scope='.length).trim();
    } else if (rawArg.startsWith('--backup-dir=')) {
      args.backupDir = rawArg.slice('--backup-dir='.length).trim();
    } else if (rawArg === '--confirm-backup-verified') {
      args.backupConfirmed = true;
    }
  }

  return args;
}

function resolveConfig() {
  const fileEnv = parseDotEnv(ENV_PATH);
  const env = { ...fileEnv, ...process.env };

  if (env.DATABASE_URL) {
    const url = new URL(env.DATABASE_URL);
    return {
      databaseClient: toText(env.DATABASE_CLIENT).toLowerCase(),
      connection: {
        connectionString: env.DATABASE_URL,
        ssl: String(env.DATABASE_SSL || '').toLowerCase() === 'true' ? { rejectUnauthorized: false } : false,
      },
      databaseName: decodeURIComponent(url.pathname.replace(/^\//, '')),
      host: url.hostname,
      port: Number(url.port || 5432),
      user: decodeURIComponent(url.username),
    };
  }

  return {
    databaseClient: toText(env.DATABASE_CLIENT).toLowerCase(),
    connection: {
      host: env.DATABASE_HOST || '127.0.0.1',
      port: Number(env.DATABASE_PORT || 5432),
      database: env.DATABASE_NAME,
      user: env.DATABASE_USERNAME,
      password: env.DATABASE_PASSWORD,
      ssl: String(env.DATABASE_SSL || '').toLowerCase() === 'true' ? { rejectUnauthorized: false } : false,
    },
    databaseName: env.DATABASE_NAME,
    host: env.DATABASE_HOST || '127.0.0.1',
    port: Number(env.DATABASE_PORT || 5432),
    user: env.DATABASE_USERNAME,
  };
}

async function tableExists(client, tableName) {
  const result = await client.query(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [tableName],
  );
  return Boolean(result.rows?.[0]?.exists);
}

async function resolveTenants(client, tenantCodes) {
  if (tenantCodes.length === 0) throw new Error('Tenant scope is required. Use --tenant=<tenant-code>.');
  const result = await client.query(
    `SELECT id, code, name FROM tenants WHERE LOWER(code) = ANY($1::text[]) ORDER BY id`,
    [tenantCodes],
  );
  const resolved = result.rows || [];
  const resolvedCodes = new Set(resolved.map((row) => toText(row.code).toLowerCase()));
  const missing = tenantCodes.filter((code) => !resolvedCodes.has(code));
  if (missing.length > 0) throw new Error(`Tenant code(s) not found: ${missing.join(', ')}`);
  return resolved;
}

async function countTenantRows(client, tenantIds) {
  const counts = {};

  const mapping = [
    ['fee_sheets', 'fee_sheets_tenant_lnk', 'fee_sheet_id'],
    ['fee_items', 'fee_items_tenant_lnk', 'fee_item_id'],
    ['payments', 'payments_tenant_lnk', 'payment_id'],
    ['payment_allocations', 'payment_allocations_tenant_lnk', 'payment_allocation_id'],
  ];

  for (const [table, linkTable, idColumn] of mapping) {
    if (!(await tableExists(client, table)) || !(await tableExists(client, linkTable))) {
      counts[table] = 0;
      continue;
    }
    const result = await client.query(
      `SELECT COUNT(DISTINCT b.id)::int AS count
       FROM ${table} b
       INNER JOIN ${linkTable} l ON l.${idColumn} = b.id
       WHERE l.tenant_id = ANY($1::int[])`,
      [tenantIds],
    );
    counts[table] = Number(result.rows?.[0]?.count || 0);
  }

  return counts;
}

async function countLegacyRows(client, tenantIds) {
  const result = {};
  const hasLegacyTable = await tableExists(client, 'fee_sheet_classes');
  const hasLegacyTenantLink = await tableExists(client, 'fee_sheet_classes_tenant_lnk');
  if (hasLegacyTable && !hasLegacyTenantLink) {
    throw new Error('Unsupported schema: fee_sheet_classes exists but fee_sheet_classes_tenant_lnk is missing.');
  }
  if (hasLegacyTable) {
    const count = await client.query(
      `SELECT COUNT(DISTINCT fsc.id)::int AS count
       FROM fee_sheet_classes fsc
       INNER JOIN fee_sheet_classes_tenant_lnk l ON l.fee_sheet_class_id = fsc.id
       WHERE l.tenant_id = ANY($1::int[])`,
      [tenantIds],
    );
    result.fee_sheet_classes = Number(count.rows?.[0]?.count || 0);
  } else {
    result.fee_sheet_classes = 0;
  }
  return result;
}

async function getOutsideTenantData(client, tenantIds) {
  const outsideTenants = [];
  const tenantResult = await client.query(
    `SELECT id, code, name FROM tenants ORDER BY id`,
  );
  for (const tenant of tenantResult.rows || []) {
    if (tenantIds.includes(Number(tenant.id))) continue;
    const counts = await countTenantRows(client, [Number(tenant.id)]);
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    if (total > 0) outsideTenants.push({ id: tenant.id, code: tenant.code, name: tenant.name, counts });
  }
  return outsideTenants;
}

async function findInboundForeignKeyTables(client, tableName) {
  const result = await client.query(
    `SELECT DISTINCT dependent.relname AS table_name
     FROM pg_constraint constraint_row
     INNER JOIN pg_class dependent ON dependent.oid = constraint_row.conrelid
     INNER JOIN pg_class referenced ON referenced.oid = constraint_row.confrelid
     WHERE constraint_row.contype = 'f'
       AND referenced.relname = $1`,
    [tableName],
  );
  return (result.rows || []).map((row) => row.table_name);
}

async function findCrossTenantLinks(client, tenantIds) {
  const issues = [];
  if (
    await tableExists(client, 'payment_allocations')
    && await tableExists(client, 'payment_allocations_tenant_lnk')
  ) {
    const allocationTenantMismatch = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM payment_allocations pa
       INNER JOIN payment_allocations_tenant_lnk pa_tenant ON pa_tenant.payment_allocation_id = pa.id
       LEFT JOIN payment_allocations_payment_lnk pa_payment ON pa_payment.payment_allocation_id = pa.id
       LEFT JOIN payments_tenant_lnk payment_tenant ON payment_tenant.payment_id = pa_payment.payment_id
       LEFT JOIN payment_allocations_fee_item_lnk pa_fee_item ON pa_fee_item.payment_allocation_id = pa.id
       LEFT JOIN fee_items_tenant_lnk fee_item_tenant ON fee_item_tenant.fee_item_id = pa_fee_item.fee_item_id
       WHERE pa_tenant.tenant_id = ANY($1::int[])
         AND (
           payment_tenant.tenant_id IS DISTINCT FROM pa_tenant.tenant_id
           OR fee_item_tenant.tenant_id IS DISTINCT FROM pa_tenant.tenant_id
         )`,
      [tenantIds],
    );
    issues.push({
      type: 'cross_tenant_allocation',
      count: Number(allocationTenantMismatch.rows?.[0]?.count || 0),
    });
  }
  if (
    await tableExists(client, 'fee_sheet_classes_fee_sheet_lnk')
    && await tableExists(client, 'fee_sheet_classes_tenant_lnk')
    && await tableExists(client, 'fee_sheets_tenant_lnk')
  ) {
    const feeSheetClassCrossTenant = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM fee_sheet_classes_fee_sheet_lnk legacy
       INNER JOIN fee_sheet_classes_tenant_lnk class_tenant ON class_tenant.fee_sheet_class_id = legacy.fee_sheet_class_id
       INNER JOIN fee_sheets_tenant_lnk fee_sheet_tenant ON fee_sheet_tenant.fee_sheet_id = legacy.fee_sheet_id
       WHERE (
           class_tenant.tenant_id = ANY($1::int[])
           OR fee_sheet_tenant.tenant_id = ANY($1::int[])
         )
         AND class_tenant.tenant_id IS DISTINCT FROM fee_sheet_tenant.tenant_id`,
      [tenantIds],
    );
    issues.push({
      type: 'legacy_fee_sheet_class_fee_sheet_cross_tenant',
      count: Number(feeSheetClassCrossTenant.rows?.[0]?.count || 0),
    });
  }
  if (
    await tableExists(client, 'fee_items_fee_sheet_class_lnk')
    && await tableExists(client, 'fee_items_tenant_lnk')
    && await tableExists(client, 'fee_sheet_classes_tenant_lnk')
  ) {
    const feeItemCrossTenant = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM fee_items_fee_sheet_class_lnk legacy
       INNER JOIN fee_items_tenant_lnk fee_item_tenant ON fee_item_tenant.fee_item_id = legacy.fee_item_id
       INNER JOIN fee_sheet_classes_tenant_lnk class_tenant ON class_tenant.fee_sheet_class_id = legacy.fee_sheet_class_id
       WHERE (
           fee_item_tenant.tenant_id = ANY($1::int[])
           OR class_tenant.tenant_id = ANY($1::int[])
         )
         AND fee_item_tenant.tenant_id IS DISTINCT FROM class_tenant.tenant_id`,
      [tenantIds],
    );
    issues.push({
      type: 'legacy_fee_item_fee_sheet_class_cross_tenant',
      count: Number(feeItemCrossTenant.rows?.[0]?.count || 0),
    });
  }
  if (await tableExists(client, 'fee_sheet_classes_fee_sheet_lnk')) {
    const legacyFeeSheetOrphans = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM fee_sheet_classes_fee_sheet_lnk legacy
       LEFT JOIN fee_sheet_classes fsc ON fsc.id = legacy.fee_sheet_class_id
       LEFT JOIN fee_sheets fs ON fs.id = legacy.fee_sheet_id
       WHERE fsc.id IS NULL OR fs.id IS NULL`,
    );
    issues.push({
      type: 'legacy_fee_sheet_class_fee_sheet_orphans',
      count: Number(legacyFeeSheetOrphans.rows?.[0]?.count || 0),
    });
  }
  if (await tableExists(client, 'fee_items_fee_sheet_class_lnk')) {
    const legacyFeeItemOrphans = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM fee_items_fee_sheet_class_lnk legacy
       LEFT JOIN fee_items fi ON fi.id = legacy.fee_item_id
       LEFT JOIN fee_sheet_classes fsc ON fsc.id = legacy.fee_sheet_class_id
       WHERE fi.id IS NULL OR fsc.id IS NULL`,
    );
    issues.push({
      type: 'legacy_fee_item_fee_sheet_class_orphans',
      count: Number(legacyFeeItemOrphans.rows?.[0]?.count || 0),
    });
  }
  return issues;
}

async function findKnownDependencies(client) {
  const knownLinkTables = new Set([
    'fee_sheets_tenant_lnk',
    'fee_items_fee_sheet_lnk',
    'fee_items_learner_lnk',
    'fee_items_tenant_lnk',
    'payments_learner_lnk',
    'payments_tenant_lnk',
    'payment_allocations_fee_item_lnk',
    'payment_allocations_payment_lnk',
    'payment_allocations_tenant_lnk',
    'fee_sheet_classes_fee_sheet_lnk',
    'fee_sheet_classes_class_lnk',
    'fee_sheet_classes_tenant_lnk',
    'fee_items_fee_sheet_class_lnk',
  ]);
  const unknown = [];
  for (const baseTable of ['fee_sheets', 'fee_items', 'payments', 'payment_allocations']) {
    if (!(await tableExists(client, baseTable))) continue;
    const inbound = await findInboundForeignKeyTables(client, baseTable);
    for (const tableName of inbound) {
      if (!knownLinkTables.has(tableName)) unknown.push({ baseTable, tableName });
    }
  }
  return unknown;
}

async function collectLinkTableNames(client) {
  const candidates = [
    'fee_sheets_tenant_lnk',
    'fee_items_fee_sheet_lnk',
    'fee_items_learner_lnk',
    'fee_items_tenant_lnk',
    'payment_allocations_fee_item_lnk',
    'payment_allocations_payment_lnk',
    'payment_allocations_tenant_lnk',
    'payments_learner_lnk',
    'payments_tenant_lnk',
    'fee_sheet_classes',
    'fee_sheet_classes_fee_sheet_lnk',
    'fee_sheet_classes_class_lnk',
    'fee_sheet_classes_tenant_lnk',
    'fee_items_fee_sheet_class_lnk',
  ];
  const existing = [];
  for (const tableName of candidates) {
    if (await tableExists(client, tableName)) existing.push(tableName);
  }
  return existing;
}

function findPgDumpExecutable() {
  if (process.env.PG_DUMP_PATH && fs.existsSync(process.env.PG_DUMP_PATH)) return process.env.PG_DUMP_PATH;
  if (process.env.POSTGRES_BIN_DIR) {
    const candidate = path.join(process.env.POSTGRES_BIN_DIR, os.platform() === 'win32' ? 'pg_dump.exe' : 'pg_dump');
    if (fs.existsSync(candidate)) return candidate;
  }
  const windowsCandidates = [
    'C:\\Program Files\\PostgreSQL\\16\\bin\\pg_dump.exe',
    'C:\\Program Files\\PostgreSQL\\15\\bin\\pg_dump.exe',
    'C:\\Program Files\\PostgreSQL\\14\\bin\\pg_dump.exe',
  ];
  for (const candidate of windowsCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const result = spawnSync(os.platform() === 'win32' ? 'where' : 'which', [os.platform() === 'win32' ? 'pg_dump.exe' : 'pg_dump'], {
    encoding: 'utf8',
  });
  if (result.status === 0) {
    const executable = toText(result.stdout).split(/\r?\n/)[0];
    if (executable && fs.existsSync(executable)) return executable;
  }
  return '';
}

function createBackup(config, args) {
  const executable = findPgDumpExecutable();
  if (!executable) throw new Error('pg_dump was not found. Set PG_DUMP_PATH or POSTGRES_BIN_DIR.');

  const backupDir = args.backupDir
    ? path.resolve(args.backupDir)
    : path.resolve(__dirname, '..', 'backups', 'fee-cleanup');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(backupDir, `${config.databaseName || 'database'}-fee-cleanup-${stamp}.dump`);

  const pgArgs = [
    '--format=custom',
    '--no-owner',
    '--no-privileges',
  ];
  if (config.host) pgArgs.push(`--host=${config.host}`);
  if (config.port) pgArgs.push(`--port=${config.port}`);
  if (config.user) pgArgs.push(`--username=${config.user}`);
  if (config.databaseName) pgArgs.push(`--dbname=${config.databaseName}`);
  pgArgs.push(`--file=${backupFile}`);

  const env = { ...process.env };
  if (config.connection.password) env.PGPASSWORD = String(config.connection.password);
  if (config.connection.connectionString) {
    pgArgs.splice(0, pgArgs.length,
      '--format=custom',
      '--no-owner',
      '--no-privileges',
      `--dbname=${config.connection.connectionString}`,
      `--file=${backupFile}`,
    );
  }

  const result = spawnSync(executable, pgArgs, { env, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`pg_dump failed: ${toText(result.stderr) || `exit code ${result.status}`}`);
  }
  if (!fs.existsSync(backupFile) || fs.statSync(backupFile).size === 0) {
    throw new Error(`Backup file was not created or is empty: ${backupFile}`);
  }
  return backupFile;
}

async function deleteTenantScope(client, tenantIds) {
  await client.query('BEGIN');
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('cogi-fee-cleanup'))`);

  await client.query(`CREATE TEMP TABLE target_fee_sheets (id int PRIMARY KEY) ON COMMIT DROP`);
  await client.query(`CREATE TEMP TABLE target_fee_items (id int PRIMARY KEY) ON COMMIT DROP`);
  await client.query(`CREATE TEMP TABLE target_payments (id int PRIMARY KEY) ON COMMIT DROP`);
  await client.query(`CREATE TEMP TABLE target_allocations (id int PRIMARY KEY) ON COMMIT DROP`);

  await client.query(`
    INSERT INTO target_fee_sheets (id)
    SELECT DISTINCT fs.id
    FROM fee_sheets fs
    INNER JOIN fee_sheets_tenant_lnk l ON l.fee_sheet_id = fs.id
    WHERE l.tenant_id = ANY($1::int[])
  `, [tenantIds]);
  await client.query(`
    INSERT INTO target_fee_items (id)
    SELECT DISTINCT fi.id
    FROM fee_items fi
    INNER JOIN fee_items_tenant_lnk l ON l.fee_item_id = fi.id
    WHERE l.tenant_id = ANY($1::int[])
  `, [tenantIds]);
  await client.query(`
    INSERT INTO target_payments (id)
    SELECT DISTINCT p.id
    FROM payments p
    INNER JOIN payments_tenant_lnk l ON l.payment_id = p.id
    WHERE l.tenant_id = ANY($1::int[])
  `, [tenantIds]);
  await client.query(`
    INSERT INTO target_allocations (id)
    SELECT DISTINCT pa.id
    FROM payment_allocations pa
    INNER JOIN payment_allocations_tenant_lnk l ON l.payment_allocation_id = pa.id
    WHERE l.tenant_id = ANY($1::int[])
  `, [tenantIds]);

  const deleteLinksByTarget = async (linkTable, idColumn, targetTable) => {
    if (!(await tableExists(client, linkTable))) return;
    await client.query(
      `DELETE FROM ${linkTable} l
       USING ${targetTable} t
       WHERE l.${idColumn} = t.id`,
    );
  };

  await deleteLinksByTarget('payment_allocations_fee_item_lnk', 'payment_allocation_id', 'target_allocations');
  await deleteLinksByTarget('payment_allocations_payment_lnk', 'payment_allocation_id', 'target_allocations');
  await deleteLinksByTarget('payment_allocations_tenant_lnk', 'payment_allocation_id', 'target_allocations');

  const allocationsResult = await client.query(`
    DELETE FROM payment_allocations pa
    USING target_allocations t
    WHERE pa.id = t.id
  `);

  await deleteLinksByTarget('payments_learner_lnk', 'payment_id', 'target_payments');
  await deleteLinksByTarget('payments_tenant_lnk', 'payment_id', 'target_payments');

  const paymentsResult = await client.query(`
    DELETE FROM payments p
    USING target_payments t
    WHERE p.id = t.id
  `);

  await deleteLinksByTarget('fee_items_fee_sheet_lnk', 'fee_item_id', 'target_fee_items');
  await deleteLinksByTarget('fee_items_learner_lnk', 'fee_item_id', 'target_fee_items');
  await deleteLinksByTarget('fee_items_tenant_lnk', 'fee_item_id', 'target_fee_items');

  const feeItemsResult = await client.query(`
    DELETE FROM fee_items fi
    USING target_fee_items t
    WHERE fi.id = t.id
  `);

  await deleteLinksByTarget('fee_sheets_tenant_lnk', 'fee_sheet_id', 'target_fee_sheets');

  const feeSheetsResult = await client.query(`
    DELETE FROM fee_sheets fs
    USING target_fee_sheets t
    WHERE fs.id = t.id
  `);

  let legacyDeleted = 0;
  if (await tableExists(client, 'fee_sheet_classes')) {
    if (!(await tableExists(client, 'fee_sheet_classes_tenant_lnk'))) {
      throw new Error('Unsupported schema: fee_sheet_classes exists but fee_sheet_classes_tenant_lnk is missing.');
    }
    await client.query(`CREATE TEMP TABLE target_legacy_fee_sheet_classes (id int PRIMARY KEY) ON COMMIT DROP`);
    await client.query(`
      INSERT INTO target_legacy_fee_sheet_classes (id)
      SELECT DISTINCT fsc.id
      FROM fee_sheet_classes fsc
      INNER JOIN fee_sheet_classes_tenant_lnk l ON l.fee_sheet_class_id = fsc.id
      WHERE l.tenant_id = ANY($1::int[])
    `, [tenantIds]);
    if (await tableExists(client, 'fee_items_fee_sheet_class_lnk')) {
      await client.query(`
        DELETE FROM fee_items_fee_sheet_class_lnk l
        USING target_legacy_fee_sheet_classes t
        WHERE l.fee_sheet_class_id = t.id
      `);
    }
    await deleteLinksByTarget('fee_sheet_classes_fee_sheet_lnk', 'fee_sheet_class_id', 'target_legacy_fee_sheet_classes');
    await deleteLinksByTarget('fee_sheet_classes_class_lnk', 'fee_sheet_class_id', 'target_legacy_fee_sheet_classes');
    await deleteLinksByTarget('fee_sheet_classes_tenant_lnk', 'fee_sheet_class_id', 'target_legacy_fee_sheet_classes');
    const legacyResult = await client.query(`
      DELETE FROM fee_sheet_classes fsc
      USING target_legacy_fee_sheet_classes t
      WHERE fsc.id = t.id
    `);
    legacyDeleted = legacyResult.rowCount || 0;
  }

  await client.query('COMMIT');
  return {
    feeSheetsDeleted: feeSheetsResult.rowCount || 0,
    feeItemsDeleted: feeItemsResult.rowCount || 0,
    paymentsDeleted: paymentsResult.rowCount || 0,
    allocationsDeleted: allocationsResult.rowCount || 0,
    legacyDeleted,
  };
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const args = parseArgs(rawArgs);
  if (!['local', 'production'].includes(args.targetEnv)) {
    throw new Error('--target-env must be local or production.');
  }
  if (args.targetEnv === 'production' && !args.allowProduction) {
    throw new Error('Production cleanup requires --allow-production.');
  }
  const interactive = args.tenants.length === 0 && !args.execute && !rawArgs.includes('--dry-run');
  if (args.tenants.length === 0) {
    if (!interactive || !hasInteractiveTerminal()) {
      throw new Error('Tenant scope is required. Use exactly one --tenant=<tenant-code>, or run interactively.');
    }
    args.tenants = [await requestTenantCode()];
  }
  args.tenants = [...new Set(args.tenants)];
  if (args.tenants.length !== 1) {
    throw new Error('Cleanup fee collection processes exactly one tenant per execution.');
  }

  const config = resolveConfig();
  if (!['postgres', 'postgresql', 'pg', ''].includes(config.databaseClient)) {
    throw new Error(`Unsupported DATABASE_CLIENT=${config.databaseClient || 'undefined'}. PostgreSQL is required.`);
  }
  if (!config.databaseName) throw new Error('Database name is not configured.');

  const client = new Client(config.connection);
  await client.connect();

  let report;
  try {
    const tenants = await resolveTenants(client, args.tenants);
    const tenantIds = tenants.map((tenant) => Number(tenant.id));
    const counts = await countTenantRows(client, tenantIds);
    const legacyCounts = await countLegacyRows(client, tenantIds);
    const outsideTenants = await getOutsideTenantData(client, tenantIds);
    const crossTenantIssues = await findCrossTenantLinks(client, tenantIds);
    const unknownDependencies = await findKnownDependencies(client);
    const linkTables = await collectLinkTableNames(client);

    report = {
      ok: true,
      mode: args.execute ? 'execute' : 'dry-run',
      targetEnv: args.targetEnv,
      database: {
        host: config.host,
        port: config.port,
        name: config.databaseName,
        user: config.user,
      },
      tenants,
      tenantScopeCodes: args.tenants,
      expectedDeletedByTable: counts,
      legacyTables: {
        fee_sheet_classes: legacyCounts.fee_sheet_classes,
      },
      existingRelationTables: linkTables,
      outsideTenantData: outsideTenants,
      crossTenantIssues: crossTenantIssues,
      unknownInboundDependencies: unknownDependencies,
    };

    console.log(JSON.stringify(report, null, 2));

    if (interactive) {
      const confirmation = await requestDestructiveConfirmation({
        tenantCode: tenants[0].code,
        databaseName: config.databaseName,
      });
      args.execute = true;
      args.confirmDatabase = confirmation.databaseName;
      args.confirmScope = confirmation.tenantCode;
      args.backupConfirmed = confirmation.backupConfirmed;
    }

    if (!args.execute) return;

    if (args.targetEnv === 'production' && args.confirmDatabase !== config.databaseName) {
      throw new Error(`Production requires --confirm-database=${config.databaseName}.`);
    }
    if (!args.confirmDatabase) {
      throw new Error('--confirm-database=<database-name> is required for execute.');
    }
    if (args.confirmDatabase !== config.databaseName) {
      throw new Error(`Confirmed database "${args.confirmDatabase}" does not match connected database "${config.databaseName}".`);
    }

    const confirmedScope = args.confirmScope
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
      .sort();
    const expectedScope = [...new Set(args.tenants)].sort();
    if (confirmedScope.join(',') !== expectedScope.join(',')) {
      throw new Error(`--confirm-scope must exactly match tenant scope: ${expectedScope.join(',')}`);
    }
    if (!args.backupConfirmed) {
      throw new Error('Execution requires --confirm-backup-verified after a database backup has been created and checked, or interactive YES confirmation.');
    }

    const crossTenantCount = crossTenantIssues.reduce((sum, issue) => sum + Number(issue.count || 0), 0);
    if (crossTenantCount > 0) {
      throw new Error(`Cleanup blocked: ${crossTenantCount} cross-tenant fee allocation link(s) found.`);
    }
    if (unknownDependencies.length > 0) {
      throw new Error(`Cleanup blocked: unknown inbound dependencies found: ${unknownDependencies.map((item) => `${item.baseTable}->${item.tableName}`).join(', ')}`);
    }

    const backupFile = createBackup(config, args);
    report.backupFile = backupFile;
    console.log(JSON.stringify({ backupCreated: backupFile }, null, 2));

    const deleted = await deleteTenantScope(client, tenantIds);
    report.deleted = deleted;
    console.log(JSON.stringify({ cleanupCommitted: true, deleted, backupFile }, null, 2));
  } catch (error) {
    if (client._queryable === false) throw error;
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw error;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(JSON.stringify({
      ok: false,
      message: error?.message || String(error),
    }, null, 2));
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  resolveConfig,
  parseDotEnv,
  findKnownDependencies,
  collectLinkTableNames,
  findCrossTenantLinks,
  deleteTenantScope,
};
