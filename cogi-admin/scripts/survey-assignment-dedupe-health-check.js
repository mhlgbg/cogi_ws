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
  const windowArg = process.argv.find((arg) => arg.startsWith('--window-hours='));
  const parsedWindow = Number(windowArg ? windowArg.split('=')[1] : '');
  const windowHours = Number.isFinite(parsedWindow) && parsedWindow > 0 ? parsedWindow : 24;
  return { windowHours };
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

async function queryPrecheck(client) {
  const [nullRow, emptyRow, invalidFormatRow, duplicateRow] = await Promise.all([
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
  ]);

  return {
    activeMissingDedupeKey: Number(nullRow.rows?.[0]?.total || 0),
    activeEmptyDedupeKey: Number(emptyRow.rows?.[0]?.total || 0),
    activeInvalidFormatDedupeKey: Number(invalidFormatRow.rows?.[0]?.total || 0),
    activeDuplicateGroups: Number(duplicateRow.rows?.[0]?.duplicate_groups || 0),
  };
}

async function queryIndexStatus(client) {
  const result = await client.query(
    `
      SELECT
        idx.relname AS index_name,
        ix.indisvalid,
        ix.indisready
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

async function main() {
  const args = parseArgs();
  const config = resolveConfig();
  if (!isPostgresClientName(config.databaseClient)) {
    throw new Error(`Unsupported DATABASE_CLIENT=${config.databaseClient || 'undefined'}. PostgreSQL is required.`);
  }

  const client = new Client(config.connection);
  await client.connect();

  try {
    const output = {
      generatedAt: new Date().toISOString(),
      windowHours: args.windowHours,
      protectionStatus: {
        index: await queryIndexStatus(client),
        constraint: await queryConstraintStatus(client),
      },
      dedupeHealth: await queryPrecheck(client),
      activity: {
        assignmentsCreatedInWindow: Number((await client.query(
          `
            SELECT COUNT(*)::int AS total
            FROM survey_assignments
            WHERE created_at >= NOW() - ($1::text || ' hours')::interval
          `,
          [String(args.windowHours)],
        )).rows?.[0]?.total || 0),
        activeAssignments: Number((await client.query(
          `
            SELECT COUNT(*)::int AS total
            FROM survey_assignments
            WHERE is_deleted IS DISTINCT FROM TRUE
          `,
        )).rows?.[0]?.total || 0),
      },
      tenantCampaignOutliers: (await client.query(
        `
          WITH active_base AS (
            SELECT
              sa.id,
              sa.dedupe_key,
              tl.tenant_id::text AS tenant_id,
              cl.survey_campaign_id::text AS campaign_id
            FROM survey_assignments sa
            LEFT JOIN survey_assignments_tenant_lnk tl ON tl.survey_assignment_id = sa.id
            LEFT JOIN survey_assignments_survey_campaign_lnk cl ON cl.survey_assignment_id = sa.id
            WHERE sa.is_deleted IS DISTINCT FROM TRUE
          )
          SELECT
            tenant_id,
            campaign_id,
            COUNT(*) FILTER (WHERE dedupe_key IS NULL OR btrim(dedupe_key) = '')::int AS missing_or_empty,
            COUNT(*) FILTER (WHERE dedupe_key IS NOT NULL AND dedupe_key !~ '^[0-9a-f]{64}$')::int AS invalid_format
          FROM active_base
          GROUP BY tenant_id, campaign_id
          HAVING
            COUNT(*) FILTER (WHERE dedupe_key IS NULL OR btrim(dedupe_key) = '') > 0
            OR COUNT(*) FILTER (WHERE dedupe_key IS NOT NULL AND dedupe_key !~ '^[0-9a-f]{64}$') > 0
          ORDER BY missing_or_empty DESC, invalid_format DESC
          LIMIT 100
        `,
      )).rows || [],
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
