const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const INDEX_NAME = 'ux_survey_assignments_active_dedupe_key';
const CONSTRAINT_NAME = 'ck_survey_assignments_active_dedupe_key';
const DEDUPE_MIGRATION_NAME = '20261116_001_add_survey_assignment_dedupe_key';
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

function resolveConfig() {
  const fileEnv = parseDotEnv(ENV_PATH);
  const env = { ...fileEnv, ...process.env };
  return {
    databaseClient: toTrimmedString(env.DATABASE_CLIENT),
    nodeEnv: toTrimmedString(env.NODE_ENV || process.env.NODE_ENV || ''),
    appEnv: toTrimmedString(env.APP_ENV || ''),
    databaseHost: toTrimmedString(env.DATABASE_HOST || ''),
    databaseName: toTrimmedString(env.DATABASE_NAME || ''),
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

async function queryScalar(client, sql, params = []) {
  const result = await client.query(sql, params);
  const row = result.rows?.[0] || {};
  const firstKey = Object.keys(row)[0];
  return firstKey ? row[firstKey] : null;
}

async function queryPrecheck(client) {
  const [nullRow, emptyRow, invalidFormatRow, duplicateRow, brokenLinkRow] = await Promise.all([
    client.query(`
      SELECT COUNT(*)::int AS total
      FROM survey_assignments
      WHERE is_deleted IS DISTINCT FROM TRUE
        AND dedupe_key IS NULL
    `),
    client.query(`
      SELECT COUNT(*)::int AS total
      FROM survey_assignments
      WHERE is_deleted IS DISTINCT FROM TRUE
        AND dedupe_key IS NOT NULL
        AND btrim(dedupe_key) = ''
    `),
    client.query(`
      SELECT COUNT(*)::int AS total
      FROM survey_assignments
      WHERE is_deleted IS DISTINCT FROM TRUE
        AND dedupe_key IS NOT NULL
        AND dedupe_key !~ '^[0-9a-f]{64}$'
    `),
    client.query(`
      SELECT COUNT(*)::int AS duplicate_groups
      FROM (
        SELECT dedupe_key
        FROM survey_assignments
        WHERE is_deleted IS DISTINCT FROM TRUE
          AND dedupe_key IS NOT NULL
          AND btrim(dedupe_key) <> ''
        GROUP BY dedupe_key
        HAVING COUNT(*) > 1
      ) t
    `),
    client.query(`
      WITH link_counts AS (
        SELECT
          sa.id,
          COALESCE(tl.c, 0) AS tenant_count,
          COALESCE(cl.c, 0) AS campaign_count,
          COALESCE(rl.c, 0) AS respondent_count
        FROM survey_assignments sa
        LEFT JOIN (
          SELECT survey_assignment_id, COUNT(*)::int AS c
          FROM survey_assignments_tenant_lnk
          GROUP BY survey_assignment_id
        ) tl ON tl.survey_assignment_id = sa.id
        LEFT JOIN (
          SELECT survey_assignment_id, COUNT(*)::int AS c
          FROM survey_assignments_survey_campaign_lnk
          GROUP BY survey_assignment_id
        ) cl ON cl.survey_assignment_id = sa.id
        LEFT JOIN (
          SELECT survey_assignment_id, COUNT(*)::int AS c
          FROM survey_assignments_respondent_lnk
          GROUP BY survey_assignment_id
        ) rl ON rl.survey_assignment_id = sa.id
      )
      SELECT COUNT(*)::int AS total
      FROM link_counts
      WHERE tenant_count <> 1 OR campaign_count <> 1 OR respondent_count <> 1
    `),
  ]);

  return {
    activeMissingDedupeKey: Number(nullRow.rows?.[0]?.total || 0),
    activeEmptyDedupeKey: Number(emptyRow.rows?.[0]?.total || 0),
    activeInvalidFormatDedupeKey: Number(invalidFormatRow.rows?.[0]?.total || 0),
    activeDuplicateGroups: Number(duplicateRow.rows?.[0]?.duplicate_groups || 0),
    brokenLinkAssignments: Number(brokenLinkRow.rows?.[0]?.total || 0),
  };
}

async function queryIndexStatus(client) {
  const result = await client.query(
    `
      SELECT
        idx.relname AS index_name,
        ix.indisvalid,
        ix.indisready,
        pg_get_indexdef(idx.oid) AS index_definition
      FROM pg_class idx
      JOIN pg_index ix ON ix.indexrelid = idx.oid
      JOIN pg_class tbl ON tbl.oid = ix.indrelid
      JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
      WHERE ns.nspname = current_schema()
        AND tbl.relname = 'survey_assignments'
        AND idx.relname = $1
      LIMIT 1
    `,
    [INDEX_NAME],
  );
  return result.rows?.[0] || null;
}

async function queryConstraintStatus(client) {
  const result = await client.query(
    `
      SELECT conname, convalidated
      FROM pg_constraint
      WHERE conname = $1
      LIMIT 1
    `,
    [CONSTRAINT_NAME],
  );
  return result.rows?.[0] || null;
}

async function queryTableExists(client, tableName) {
  const exists = await queryScalar(
    client,
    `
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name = $1
      ) AS exists
    `,
    [tableName],
  );
  return Boolean(exists);
}

async function queryColumnExists(client, tableName, columnName) {
  const exists = await queryScalar(
    client,
    `
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = $1
          AND column_name = $2
      ) AS exists
    `,
    [tableName, columnName],
  );
  return Boolean(exists);
}

async function queryMigrationTables(client) {
  const result = await client.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = current_schema()
      AND table_name ILIKE '%migration%'
    ORDER BY table_name
  `);

  return (result.rows || []).map((row) => row.table_name);
}

async function queryDedupeMigrationEvidence(client, tableName) {
  if (!/^[a-zA-Z0-9_]+$/.test(tableName)) {
    return {
      table: tableName,
      columnProbe: null,
      matchedRows: null,
    };
  }

  const columnsResult = await client.query(
    `
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = $1
      ORDER BY ordinal_position
    `,
    [tableName],
  );
  const columns = columnsResult.rows || [];
  const candidate = columns.find((col) => {
    const name = toTrimmedString(col.column_name).toLowerCase();
    const dataType = toTrimmedString(col.data_type).toLowerCase();
    return (name.includes('name') || name.includes('file') || name.includes('migration')) && dataType.includes('char');
  });

  if (!candidate?.column_name || !/^[a-zA-Z0-9_]+$/.test(candidate.column_name)) {
    return {
      table: tableName,
      columnProbe: null,
      matchedRows: null,
    };
  }

  const sql = `
    SELECT COUNT(*)::int AS total
    FROM ${tableName}
    WHERE LOWER(COALESCE(${candidate.column_name}::text, '')) LIKE $1
  `;
  const result = await client.query(sql, [`%${DEDUPE_MIGRATION_NAME.toLowerCase()}%`]);
  return {
    table: tableName,
    columnProbe: candidate.column_name,
    matchedRows: Number(result.rows?.[0]?.total || 0),
  };
}

async function main() {
  const config = resolveConfig();
  if (!isPostgresClientName(config.databaseClient)) {
    throw new Error(`Unsupported DATABASE_CLIENT=${config.databaseClient || 'undefined'}. PostgreSQL is required.`);
  }

  const client = new Client(config.connection);
  await client.connect();

  try {
    const migrationTables = await queryMigrationTables(client);
    const migrationEvidence = [];
    for (const tableName of migrationTables) {
      migrationEvidence.push(await queryDedupeMigrationEvidence(client, tableName));
    }

    const output = {
      generatedAt: new Date().toISOString(),
      environment: {
        databaseClient: config.databaseClient,
        nodeEnv: config.nodeEnv || null,
        appEnv: config.appEnv || null,
        databaseHost: config.databaseHost || null,
        databaseName: config.databaseName || null,
      },
      postgres: {
        version: await queryScalar(client, 'SELECT version() AS version'),
        serverVersionNum: await queryScalar(client, 'SHOW server_version_num'),
        currentDatabase: await queryScalar(client, 'SELECT current_database() AS db'),
        currentSchema: await queryScalar(client, 'SELECT current_schema() AS schema'),
        dbSizePretty: await queryScalar(client, 'SELECT pg_size_pretty(pg_database_size(current_database())) AS size'),
      },
      schemaReadiness: {
        surveyAssignmentsTableExists: await queryTableExists(client, 'survey_assignments'),
        dedupeKeyColumnExists: await queryColumnExists(client, 'survey_assignments', 'dedupe_key'),
        tenantLinkTableExists: await queryTableExists(client, 'survey_assignments_tenant_lnk'),
        campaignLinkTableExists: await queryTableExists(client, 'survey_assignments_survey_campaign_lnk'),
        respondentLinkTableExists: await queryTableExists(client, 'survey_assignments_respondent_lnk'),
      },
      migrationEvidence: {
        dedupeMigrationName: DEDUPE_MIGRATION_NAME,
        migrationTables,
        probes: migrationEvidence,
      },
      dedupeProtectionStatus: {
        index: await queryIndexStatus(client),
        constraint: await queryConstraintStatus(client),
      },
      precheck: await queryPrecheck(client),
    };

    console.log(JSON.stringify(output, null, 2));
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
