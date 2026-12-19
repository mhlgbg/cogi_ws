const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { Client } = require('pg');

function readEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const result = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    result[match[1]] = value;
  }
  return result;
}

function quoteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function replaceDatabaseInUrl(connectionUrl, dbName) {
  const parsed = new URL(connectionUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

function randomToken(length = 24) {
  return require('node:crypto').randomBytes(length).toString('hex');
}

function runSchemaOnlyClone(envFile, dbUrl, sourceDbName, targetDbName) {
  const pgBin = 'C:\\Program Files\\PostgreSQL\\16\\bin';
  const pgDump = path.join(pgBin, 'pg_dump.exe');
  const psql = path.join(pgBin, 'psql.exe');
  const tempDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cogi-vote-test-'));
  const dumpPath = path.join(tempDir, 'schema.sql');
  let args;
  const env = { ...process.env };

  if (dbUrl) {
    args = ['--schema-only', '--no-owner', '--no-acl', '--dbname', dbUrl, '--file', dumpPath];
  } else {
    const host = process.env.DATABASE_HOST || envFile.DATABASE_HOST || '127.0.0.1';
    const port = process.env.DATABASE_PORT || envFile.DATABASE_PORT || '5432';
    const user = process.env.DATABASE_USERNAME || process.env.DATABASE_USER || envFile.DATABASE_USERNAME || envFile.DATABASE_USER;
    env.PGPASSWORD = process.env.DATABASE_PASSWORD || envFile.DATABASE_PASSWORD || '';
    args = ['-h', host, '-p', port, '-U', user, '-d', sourceDbName, '--schema-only', '--no-owner', '--no-acl', '-f', dumpPath];
  }

  const dump = spawnSync(pgDump, args, { env, encoding: 'utf8', stdio: 'pipe' });
  if (dump.status !== 0) {
    throw new Error(`[vote test runner] pg_dump schema-only failed: ${(dump.stderr || '').trim()}`);
  }

  let restoreArgs;
  if (dbUrl) {
    const targetUrl = replaceDatabaseInUrl(dbUrl, targetDbName);
    restoreArgs = ['--dbname', targetUrl, '--file', dumpPath];
  } else {
    const host = process.env.DATABASE_HOST || envFile.DATABASE_HOST || '127.0.0.1';
    const port = process.env.DATABASE_PORT || envFile.DATABASE_PORT || '5432';
    const user = process.env.DATABASE_USERNAME || process.env.DATABASE_USER || envFile.DATABASE_USERNAME || envFile.DATABASE_USER;
    env.PGPASSWORD = process.env.DATABASE_PASSWORD || envFile.DATABASE_PASSWORD || '';
    restoreArgs = ['-h', host, '-p', port, '-U', user, '-d', targetDbName, '-f', dumpPath];
  }

  const restore = spawnSync(psql, restoreArgs, { env, encoding: 'utf8', stdio: 'pipe' });
  if (restore.status !== 0) {
    throw new Error(`[vote test runner] Schema restore failed: ${(restore.stderr || '').trim()}`);
  }

  for (const historyTable of ['strapi_migrations_internal', 'strapi_migrations', 'knex_migrations']) {
    const migrationDumpPath = path.join(tempDir, `${historyTable}.sql`);
    let historyArgs;
    if (dbUrl) {
      historyArgs = ['--data-only', '--no-owner', '--no-acl', '--dbname', dbUrl, '--table', historyTable, '--file', migrationDumpPath];
    } else {
      const host = process.env.DATABASE_HOST || envFile.DATABASE_HOST || '127.0.0.1';
      const port = process.env.DATABASE_PORT || envFile.DATABASE_PORT || '5432';
      const user = process.env.DATABASE_USERNAME || process.env.DATABASE_USER || envFile.DATABASE_USERNAME || envFile.DATABASE_USER;
      env.PGPASSWORD = process.env.DATABASE_PASSWORD || envFile.DATABASE_PASSWORD || '';
      historyArgs = ['-h', host, '-p', port, '-U', user, '-d', sourceDbName, '--data-only', '--no-owner', '--no-acl', '-t', historyTable, '-f', migrationDumpPath];
    }
    const historyDump = spawnSync(pgDump, historyArgs, { env, encoding: 'utf8', stdio: 'pipe' });
    if (historyDump.status === 0 && fs.existsSync(migrationDumpPath) && fs.statSync(migrationDumpPath).size > 0) {
      let historyRestoreArgs;
      if (dbUrl) {
        historyRestoreArgs = ['--dbname', replaceDatabaseInUrl(dbUrl, targetDbName), '--file', migrationDumpPath];
      } else {
        const host = process.env.DATABASE_HOST || envFile.DATABASE_HOST || '127.0.0.1';
        const port = process.env.DATABASE_PORT || envFile.DATABASE_PORT || '5432';
        const user = process.env.DATABASE_USERNAME || process.env.DATABASE_USER || envFile.DATABASE_USERNAME || envFile.DATABASE_USER;
        env.PGPASSWORD = process.env.DATABASE_PASSWORD || envFile.DATABASE_PASSWORD || '';
        historyRestoreArgs = ['-h', host, '-p', port, '-U', user, '-d', targetDbName, '-f', migrationDumpPath];
      }
      const historyRestore = spawnSync(psql, historyRestoreArgs, { env, encoding: 'utf8', stdio: 'pipe' });
      if (historyRestore.status !== 0) {
        throw new Error(`[vote test runner] Migration history restore failed for ${historyTable}: ${(historyRestore.stderr || '').trim()}`);
      }
    }
  }

  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function main() {
  const envFile = readEnvFile(path.resolve(__dirname, '..', '.env'));
  const host = process.env.COGI_VOTE_TEST_HOST || envFile.COGI_VOTE_TEST_HOST || '127.0.0.1';
  const port = Number(process.env.COGI_VOTE_TEST_PORT || envFile.COGI_VOTE_TEST_PORT || 5432);
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('[vote test runner] Refusing non-loopback PostgreSQL test host');
  }

  const adminHost = process.env.DATABASE_HOST || envFile.DATABASE_HOST || '127.0.0.1';
  const adminPort = Number(process.env.DATABASE_PORT || envFile.DATABASE_PORT || 5432);
  if (!['127.0.0.1', 'localhost', '::1'].includes(adminHost) || adminPort !== port) {
    throw new Error('[vote test runner] Test host/port does not match isolated local PostgreSQL');
  }

  const adminUser = process.env.DATABASE_USERNAME || process.env.DATABASE_USER || envFile.DATABASE_USERNAME || envFile.DATABASE_USER;
  const adminPassword = process.env.DATABASE_PASSWORD || envFile.DATABASE_PASSWORD;
  const adminDatabase = process.env.DATABASE_NAME || envFile.DATABASE_NAME || '';
  if (!adminUser || !adminPassword || /production|prod/i.test(adminDatabase)) {
    throw new Error('[vote test runner] Refusing unsafe PostgreSQL provisioning configuration');
  }

  const suffix = `${Date.now()}_${process.pid}_${randomToken(4)}`;
  const dbName = `cogi_vote_phase4a_test_${suffix}`;
  const roleName = `cogi_vote_test_${suffix}`;
  const rolePassword = randomToken(24);

  const admin = new Client({
    host,
    port,
    database: 'postgres',
    user: adminUser,
    password: adminPassword,
  });
  await admin.connect();

  let exitCode = 1;
  try {
    await admin.query(`create role ${quoteIdentifier(roleName)} login password '${rolePassword.replace(/'/g, "''")}'`);
    await admin.query(`create database ${quoteIdentifier(dbName)} owner ${quoteIdentifier(roleName)}`);

    const childEnv = {
      ...process.env,
      NODE_ENV: 'test',
      COGI_VOTE_TEST_DATABASE: '1',
      DATABASE_CLIENT: 'postgres',
      DATABASE_HOST: host,
      DATABASE_PORT: String(port),
      DATABASE_NAME: dbName,
      DATABASE_USERNAME: roleName,
      DATABASE_PASSWORD: rolePassword,
      DATABASE_URL: '',
      GAME_XP_RUNNER_ENABLED: 'false',
      STRAVA_SYNC_RUNNER_ENABLED: 'false',
      STRAVA_WEBHOOK_RUNNER_ENABLED: 'false',
    };

    await admin.query(`alter database ${quoteIdentifier(dbName)} set timezone to 'UTC'`);

    exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--test', './scripts/vote-phase4a-foundation.integration.test.js'], {
        cwd: path.resolve(__dirname, '..'),
        env: childEnv,
        stdio: 'inherit',
        shell: false,
      });
      child.on('error', reject);
      child.on('exit', (code) => resolve(code ?? 1));
    });
  } finally {
    const cleanupErrors = [];
    try {
      await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1', [dbName]);
    } catch (error) {
      cleanupErrors.push(`terminate: ${error.message}`);
    }
    try {
      await admin.query(`drop database if exists ${quoteIdentifier(dbName)}`);
    } catch (error) {
      cleanupErrors.push(`database: ${error.message}`);
    }
    try {
      await admin.query(`drop role if exists ${quoteIdentifier(roleName)}`);
    } catch (error) {
      cleanupErrors.push(`role: ${error.message}`);
    }
    await admin.end();
    if (cleanupErrors.length > 0) {
      throw new Error(`[vote test runner] Disposable cleanup failed: ${cleanupErrors.join('; ')}`);
    }
  }

  if (exitCode !== 0) process.exitCode = exitCode;
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
