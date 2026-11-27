const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const INDEX_NAME = 'ux_survey_assignments_active_dedupe_key';
const CONSTRAINT_NAME = 'ck_survey_assignments_active_dedupe_key';
const ENV_PATH = path.resolve(__dirname, '..', '.env');

function parseDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};

  const output = {};
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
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

function toTrimmedString(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function isPostgresClientName(value) {
  const normalized = toTrimmedString(value).toLowerCase();
  return normalized === 'postgres' || normalized === 'postgresql' || normalized === 'pg';
}

function parseArgs() {
  const rawArgs = process.argv.slice(2);
  const argv = new Set(rawArgs);
  const targetEnvArg = rawArgs.find((arg) => arg.startsWith('--target-env='));
  return {
    dropIndex: argv.has('--drop-index'),
    dropConstraint: argv.has('--drop-constraint'),
    allowProduction: argv.has('--allow-production'),
    confirmRollback: argv.has('--confirm-rollback'),
    targetEnv: toTrimmedString(targetEnvArg ? targetEnvArg.split('=')[1] : '') || 'local',
  };
}

function resolveConfig() {
  const fileEnv = parseDotEnv(ENV_PATH);
  const env = { ...fileEnv, ...process.env };
  return {
    databaseClient: toTrimmedString(env.DATABASE_CLIENT),
    connection: {
      connectionString: env.DATABASE_URL || undefined,
      host: env.DATABASE_HOST || '127.0.0.1',
      port: Number(env.DATABASE_PORT || 5432),
      database: env.DATABASE_NAME || undefined,
      user: env.DATABASE_USERNAME || undefined,
      password: env.DATABASE_PASSWORD || undefined,
      ssl: String(env.DATABASE_SSL || '').toLowerCase() === 'true' ? { rejectUnauthorized: false } : false,
    },
  };
}

async function main() {
  const args = parseArgs();
  const config = resolveConfig();

  if (!isPostgresClientName(config.databaseClient)) {
    throw new Error(`Unsupported DATABASE_CLIENT=${config.databaseClient || 'undefined'}. PostgreSQL is required.`);
  }
  if (!args.dropIndex && !args.dropConstraint) {
    throw new Error('Nothing to rollback. Use --drop-index and/or --drop-constraint.');
  }
  if (!args.confirmRollback) {
    throw new Error('Rollback requires explicit --confirm-rollback.');
  }
  if (toTrimmedString(args.targetEnv).toLowerCase() === 'production' && !args.allowProduction) {
    throw new Error('Production rollback requires --allow-production.');
  }

  const client = new Client(config.connection);
  await client.connect();

  try {
    if (args.dropConstraint) {
      await client.query(`
        ALTER TABLE survey_assignments
        DROP CONSTRAINT IF EXISTS ${CONSTRAINT_NAME}
      `);
    }

    if (args.dropIndex) {
      await client.query(`DROP INDEX CONCURRENTLY IF EXISTS ${INDEX_NAME}`);
    }

    console.log(JSON.stringify({
      ok: true,
      mode: args,
    }, null, 2));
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
  isPostgresClientName,
};
