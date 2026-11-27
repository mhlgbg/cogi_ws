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
    applyIndex: argv.has('--apply-index'),
    dropInvalidIndex: argv.has('--drop-invalid-index'),
    applyConstraint: argv.has('--apply-constraint'),
    validateConstraint: argv.has('--validate-constraint'),
    allowProduction: argv.has('--allow-production'),
    confirmChange: argv.has('--confirm-change'),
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

async function queryPrecheckDetails(client) {
  const result = await client.query(`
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
    ),
    duplicate_groups AS (
      SELECT dedupe_key, COUNT(*)::int AS duplicate_count
      FROM active_base
      WHERE dedupe_key IS NOT NULL AND btrim(dedupe_key) <> ''
      GROUP BY dedupe_key
      HAVING COUNT(*) > 1
    )
    SELECT
      ab.tenant_id,
      ab.campaign_id,
      COUNT(*) FILTER (WHERE ab.dedupe_key IS NULL)::int AS missing_count,
      COUNT(*) FILTER (WHERE ab.dedupe_key IS NOT NULL AND btrim(ab.dedupe_key) = '')::int AS empty_count,
      COUNT(*) FILTER (WHERE ab.dedupe_key IS NOT NULL AND ab.dedupe_key !~ '^[0-9a-f]{64}$')::int AS invalid_format_count,
      COALESCE(SUM(CASE WHEN dg.duplicate_count IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS duplicate_member_count
    FROM active_base ab
    LEFT JOIN duplicate_groups dg ON dg.dedupe_key = ab.dedupe_key
    GROUP BY ab.tenant_id, ab.campaign_id
    HAVING
      COUNT(*) FILTER (WHERE ab.dedupe_key IS NULL) > 0
      OR COUNT(*) FILTER (WHERE ab.dedupe_key IS NOT NULL AND btrim(ab.dedupe_key) = '') > 0
      OR COUNT(*) FILTER (WHERE ab.dedupe_key IS NOT NULL AND ab.dedupe_key !~ '^[0-9a-f]{64}$') > 0
      OR COALESCE(SUM(CASE WHEN dg.duplicate_count IS NOT NULL THEN 1 ELSE 0 END), 0) > 0
    ORDER BY duplicate_member_count DESC, missing_count DESC, invalid_format_count DESC
    LIMIT 500
  `);
  return result.rows || [];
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

function hasBlockingIssues(precheck) {
  return precheck.activeMissingDedupeKey > 0
    || precheck.activeEmptyDedupeKey > 0
    || precheck.activeInvalidFormatDedupeKey > 0
    || precheck.activeDuplicateGroups > 0;
}

function shouldGuardProduction(targetEnv) {
  return toTrimmedString(targetEnv).toLowerCase() === 'production';
}

function isMutatingMode(args) {
  return Boolean(args.applyIndex || args.dropInvalidIndex || args.applyConstraint || args.validateConstraint);
}

async function ensureConstraint(client) {
  const existing = await queryConstraintStatus(client);
  if (existing?.conname) return { created: false, validated: Boolean(existing.convalidated) };

  await client.query(`
    ALTER TABLE survey_assignments
    ADD CONSTRAINT ${CONSTRAINT_NAME}
    CHECK (
      is_deleted IS TRUE
      OR (
        dedupe_key IS NOT NULL
        AND dedupe_key ~ '^[0-9a-f]{64}$'
      )
    )
    NOT VALID
  `);

  return { created: true, validated: false };
}

async function validateConstraint(client) {
  await client.query(`ALTER TABLE survey_assignments VALIDATE CONSTRAINT ${CONSTRAINT_NAME}`);
}

async function createUniqueIndexConcurrently(client) {
  await client.query(`
    CREATE UNIQUE INDEX CONCURRENTLY ${INDEX_NAME}
    ON survey_assignments (dedupe_key)
    WHERE is_deleted IS DISTINCT FROM TRUE
  `);
}

async function dropInvalidIndexConcurrently(client) {
  await client.query(`DROP INDEX CONCURRENTLY IF EXISTS ${INDEX_NAME}`);
}

async function main() {
  const args = parseArgs();
  const config = resolveConfig();

  if (!isPostgresClientName(config.databaseClient)) {
    throw new Error(`Unsupported DATABASE_CLIENT=${config.databaseClient || 'undefined'}. PostgreSQL is required.`);
  }

  const mutatingMode = isMutatingMode(args);
  if (mutatingMode && !args.confirmChange) {
    throw new Error('Mutating mode requires --confirm-change.');
  }
  if (mutatingMode && shouldGuardProduction(args.targetEnv) && !args.allowProduction) {
    throw new Error('Production mutating mode requires --allow-production.');
  }

  const client = new Client(config.connection);
  await client.connect();

  try {
    const precheck = await queryPrecheck(client);
    const indexStatusBefore = await queryIndexStatus(client);
    const constraintStatusBefore = await queryConstraintStatus(client);

    if (args.applyIndex) {
      if (hasBlockingIssues(precheck)) {
        throw new Error(`Precheck failed: ${JSON.stringify(precheck)}`);
      }

      if (indexStatusBefore && indexStatusBefore.indisvalid === false) {
        if (!args.dropInvalidIndex) {
          throw new Error(`Index ${INDEX_NAME} exists but is INVALID. Re-run with --drop-invalid-index.`);
        }
        await dropInvalidIndexConcurrently(client);
      }

      const latestIndexStatus = await queryIndexStatus(client);
      if (!latestIndexStatus || latestIndexStatus.indisvalid !== true) {
        await createUniqueIndexConcurrently(client);
      }
    }

    if (args.applyConstraint) {
      await ensureConstraint(client);
    }

    if (args.validateConstraint) {
      const latestPrecheck = await queryPrecheck(client);
      if (latestPrecheck.activeMissingDedupeKey > 0 || latestPrecheck.activeInvalidFormatDedupeKey > 0 || latestPrecheck.activeEmptyDedupeKey > 0) {
        throw new Error(`Constraint validation blocked by invalid active dedupe keys: ${JSON.stringify(latestPrecheck)}`);
      }
      await validateConstraint(client);
    }

    const output = {
      mode: {
        applyIndex: args.applyIndex,
        dropInvalidIndex: args.dropInvalidIndex,
        applyConstraint: args.applyConstraint,
        validateConstraint: args.validateConstraint,
        confirmChange: args.confirmChange,
        allowProduction: args.allowProduction,
        targetEnv: args.targetEnv,
      },
      precheck,
      precheckDetails: await queryPrecheckDetails(client),
      indexStatusBefore,
      constraintStatusBefore,
      indexStatusAfter: await queryIndexStatus(client),
      constraintStatusAfter: await queryConstraintStatus(client),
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

module.exports = {
  parseArgs,
  isPostgresClientName,
  hasBlockingIssues,
};
