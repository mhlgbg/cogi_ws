const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const DEFAULT_BATCH_SIZE = 500;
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

function normalizeIdentifier(value) {
  return toTrimmedString(value).toUpperCase();
}

function normalizeContextType(value) {
  const normalized = toTrimmedString(value).toUpperCase();
  if (normalized === 'COURSE_LECTURER' || normalized === 'GRADUATION_EXIT') return normalized;
  return '';
}

function buildCanonicalIdentityArray(identity) {
  return [
    String(identity.tenantId),
    String(identity.campaignId),
    String(identity.respondentId),
    identity.contextType,
    identity.courseId,
    identity.classSectionId,
    identity.lecturerId,
  ];
}

function buildDedupeKey(identity) {
  const payload = JSON.stringify(buildCanonicalIdentityArray(identity));
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function resolveConfig() {
  const fileEnv = parseDotEnv(ENV_PATH);
  const env = { ...fileEnv, ...process.env };
  const argv = new Set(process.argv.slice(2));
  const apply = argv.has('--apply');
  const confirmApply = argv.has('--confirm-apply');
  const allowProduction = argv.has('--allow-production');
  const targetEnvArg = process.argv.find((arg) => arg.startsWith('--target-env='));
  const targetEnv = toTrimmedString(targetEnvArg ? targetEnvArg.split('=')[1] : '') || 'local';
  const batchArg = process.argv.find((arg) => arg.startsWith('--batch-size='));
  const parsedBatch = Number(batchArg ? batchArg.split('=')[1] : '');
  const batchSize = Number.isInteger(parsedBatch) && parsedBatch > 0 ? parsedBatch : DEFAULT_BATCH_SIZE;

  return {
    apply,
    confirmApply,
    allowProduction,
    targetEnv,
    batchSize,
    databaseClient: String(env.DATABASE_CLIENT || ''),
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

function isPostgresClientName(value) {
  const normalized = toTrimmedString(value).toLowerCase();
  return normalized === 'postgres'
    || normalized === 'postgresql'
    || normalized === 'pg';
}

async function fetchBatch(client, lastId, batchSize) {
  const result = await client.query(
    `
      SELECT
        sa.id,
        sa.dedupe_key,
        COALESCE(to_jsonb(sa)->>'context_type', to_jsonb(sa)->>'contextType', '') AS context_type,
        COALESCE(to_jsonb(sa)->>'course_id', to_jsonb(sa)->>'courseId', '') AS course_id,
        COALESCE(to_jsonb(sa)->>'class_section_id', to_jsonb(sa)->>'classSectionId', '') AS class_section_id,
        COALESCE(to_jsonb(sa)->>'lecturer_id', to_jsonb(sa)->>'lecturerId', '') AS lecturer_id,
        tl.tenant_count,
        tl.tenant_id,
        cl.campaign_count,
        cl.campaign_id,
        rl.respondent_count,
        rl.respondent_id
      FROM survey_assignments sa
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS tenant_count, MIN(tenant_id)::text AS tenant_id
        FROM survey_assignments_tenant_lnk
        WHERE survey_assignment_id = sa.id
      ) tl ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS campaign_count, MIN(survey_campaign_id)::text AS campaign_id
        FROM survey_assignments_survey_campaign_lnk
        WHERE survey_assignment_id = sa.id
      ) cl ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS respondent_count, MIN(user_id)::text AS respondent_id
        FROM survey_assignments_respondent_lnk
        WHERE survey_assignment_id = sa.id
      ) rl ON true
      WHERE sa.id > $1
      ORDER BY sa.id ASC
      LIMIT $2
    `,
    [lastId, batchSize],
  );

  return result.rows || [];
}

function classifyRow(row) {
  const issues = [];
  if (Number(row.tenant_count || 0) !== 1) issues.push('tenant_link_count_not_1');
  if (Number(row.campaign_count || 0) !== 1) issues.push('campaign_link_count_not_1');
  if (Number(row.respondent_count || 0) !== 1) issues.push('respondent_link_count_not_1');

  const contextType = normalizeContextType(row.context_type);
  if (!contextType) issues.push('invalid_context_type');

  const campaignId = Number(row.campaign_id || 0);
  if (!Number.isInteger(campaignId) || campaignId <= 0) issues.push('invalid_campaign_link_value');

  const respondentId = Number(row.respondent_id || 0);
  if (!Number.isInteger(respondentId) || respondentId <= 0) issues.push('invalid_respondent_link_value');

  const tenantId = toTrimmedString(row.tenant_id);
  if (!tenantId) issues.push('invalid_tenant_link_value');

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  const identity = {
    tenantId,
    campaignId,
    respondentId,
    contextType,
    courseId: normalizeIdentifier(row.course_id),
    classSectionId: normalizeIdentifier(row.class_section_id),
    lecturerId: normalizeIdentifier(row.lecturer_id),
  };

  return {
    ok: true,
    identity,
    dedupeKey: buildDedupeKey(identity),
  };
}

async function main() {
  const config = resolveConfig();
  if (!isPostgresClientName(config.databaseClient)) {
    throw new Error(`Unsupported DATABASE_CLIENT=${config.databaseClient || 'undefined'}. PostgreSQL is required.`);
  }
  if (config.apply && !config.confirmApply) {
    throw new Error('Apply mode requires --confirm-apply.');
  }
  if (config.apply && toTrimmedString(config.targetEnv).toLowerCase() === 'production' && !config.allowProduction) {
    throw new Error('Production apply mode requires --allow-production.');
  }

  const client = new Client(config.connection);
  await client.connect();

  let lastId = 0;
  let scanned = 0;
  let updated = 0;
  let unchanged = 0;
  const anomalies = [];

  try {
    while (true) {
      const rows = await fetchBatch(client, lastId, config.batchSize);
      if (rows.length === 0) break;

      for (const row of rows) {
        const id = Number(row.id || 0);
        if (!id) continue;

        scanned += 1;
        const classified = classifyRow(row);
        if (!classified.ok) {
          anomalies.push({
            id,
            issues: classified.issues,
            tenantCount: Number(row.tenant_count || 0),
            campaignCount: Number(row.campaign_count || 0),
            respondentCount: Number(row.respondent_count || 0),
          });
          lastId = id;
          continue;
        }

        const currentKey = toTrimmedString(row.dedupe_key);
        if (currentKey === classified.dedupeKey) {
          unchanged += 1;
          lastId = id;
          continue;
        }

        if (config.apply) {
          await client.query(
            `UPDATE survey_assignments SET dedupe_key = $2 WHERE id = $1`,
            [id, classified.dedupeKey],
          );
        }

        updated += 1;
        lastId = id;
      }
    }
  } finally {
    await client.end();
  }

  const summary = {
    mode: config.apply ? 'apply' : 'dry-run',
    targetEnv: config.targetEnv,
    confirmApply: config.confirmApply,
    allowProduction: config.allowProduction,
    batchSize: config.batchSize,
    scanned,
    updated,
    unchanged,
    anomalyCount: anomalies.length,
    anomaliesPreview: anomalies.slice(0, 100),
  };

  console.log(JSON.stringify(summary, null, 2));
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
  normalizeIdentifier,
  normalizeContextType,
  buildCanonicalIdentityArray,
  buildDedupeKey,
  classifyRow,
};
