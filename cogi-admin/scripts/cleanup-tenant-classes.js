'use strict';

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const {
  hasInteractiveTerminal,
  requestTenantCode,
  requestDestructiveConfirmation,
} = require('./cleanup-interactive');

const ENV_PATH = path.resolve(__dirname, '..', '.env');
const MAX_IDENTIFIER_LENGTH = 63;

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

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function parseArgs(rawArgs) {
  const args = {
    tenantCode: '',
    confirmTenant: '',
    confirmDatabase: '',
    targetEnv: 'local',
    allowProduction: false,
    backupConfirmed: false,
    dryRun: true,
    execute: false,
  };
  for (const arg of rawArgs) {
    if (arg === '--dry-run') {
      args.dryRun = true;
      args.execute = false;
    } else if (arg === '--execute') {
      args.execute = true;
      args.dryRun = false;
    } else if (arg === '--allow-production') {
      args.allowProduction = true;
    } else if (arg === '--confirm-backup-verified') {
      args.backupConfirmed = true;
    } else if (arg.startsWith('--tenant-code=')) {
      args.tenantCode = arg.slice('--tenant-code='.length).trim().toLowerCase();
    } else if (arg.startsWith('--confirm-tenant=')) {
      args.confirmTenant = arg.slice('--confirm-tenant='.length).trim().toLowerCase();
    } else if (arg.startsWith('--confirm-database=')) {
      args.confirmDatabase = arg.slice('--confirm-database='.length).trim();
    } else if (arg.startsWith('--target-env=')) {
      args.targetEnv = arg.slice('--target-env='.length).trim().toLowerCase();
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
      databaseClient: text(env.DATABASE_CLIENT).toLowerCase(),
      databaseName: decodeURIComponent(url.pathname.replace(/^\//, '')),
      host: url.hostname,
      port: Number(url.port || 5432),
      user: decodeURIComponent(url.username),
      connection: {
        connectionString: env.DATABASE_URL,
        ssl: String(env.DATABASE_SSL || '').toLowerCase() === 'true' ? { rejectUnauthorized: false } : false,
      },
    };
  }
  return {
    databaseClient: text(env.DATABASE_CLIENT).toLowerCase(),
    databaseName: env.DATABASE_NAME,
    host: env.DATABASE_HOST || '127.0.0.1',
    port: Number(env.DATABASE_PORT || 5432),
    user: env.DATABASE_USERNAME,
    connection: {
      host: env.DATABASE_HOST || '127.0.0.1',
      port: Number(env.DATABASE_PORT || 5432),
      database: env.DATABASE_NAME,
      user: env.DATABASE_USERNAME,
      password: env.DATABASE_PASSWORD,
      ssl: String(env.DATABASE_SSL || '').toLowerCase() === 'true' ? { rejectUnauthorized: false } : false,
    },
  };
}

function quoteIdentifier(identifier) {
  const value = text(identifier);
  if (!/^[a-z_][a-z0-9_]*$/i.test(value) || value.length > MAX_IDENTIFIER_LENGTH) {
    throw new Error(`Unsafe SQL identifier: ${value}`);
  }
  return `"${value}"`;
}

async function tableExists(client, tableName) {
  const result = await client.query('SELECT to_regclass($1) IS NOT NULL AS exists', [tableName]);
  return Boolean(result.rows?.[0]?.exists);
}

async function getTableColumns(client, tableName) {
  const result = await client.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1`,
    [tableName],
  );
  return new Set((result.rows || []).map((row) => row.column_name));
}

async function ensureRequiredColumns(client, tableName, requiredColumns) {
  if (!(await tableExists(client, tableName))) {
    throw new Error(`Unsupported schema: required table "${tableName}" was not found.`);
  }
  const existingColumns = await getTableColumns(client, tableName);
  const missingColumns = requiredColumns.filter((columnName) => !existingColumns.has(columnName));
  if (missingColumns.length) {
    throw new Error(
      `Unsupported schema: table "${tableName}" is missing required column(s): ${missingColumns.join(', ')}`,
    );
  }
  return existingColumns;
}

async function ensureSupportedSchema(client) {
  await ensureRequiredColumns(client, 'classes', ['id', 'name']);
  await ensureRequiredColumns(client, 'classes_tenant_lnk', ['class_id', 'tenant_id']);
  await ensureRequiredColumns(client, 'enrollments_class_lnk', ['enrollment_id', 'class_id']);
  await ensureRequiredColumns(client, 'class_sessions_class_lnk', ['class_session_id', 'class_id']);
  await ensureRequiredColumns(client, 'class_teacher_assignments_class_lnk', ['class_teacher_assignment_id', 'class_id']);
  await ensureRequiredColumns(client, 'class_session_attendances_class_session_lnk', ['class_session_attendance_id', 'class_session_id']);
}

async function countWhere(client, table, clauses, params = []) {
  if (!(await tableExists(client, table))) return 0;
  const result = await client.query(
    `SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(table)} ${clauses}`,
    params,
  );
  return Number(result.rows?.[0]?.count || 0);
}

async function listTenantClassIds(client, tenantId) {
  const classColumns = await ensureRequiredColumns(client, 'classes', ['id', 'name']);
  const optionalColumns = [
    { column: 'class_code', alias: 'class_code' },
    { column: 'class_status', alias: 'class_status' },
    { column: 'subject_code', alias: 'subject_code' },
    { column: 'subject', alias: 'subject' },
  ].filter((item) => classColumns.has(item.column));
  const projection = ['c.id', 'c.name'].concat(
    optionalColumns.map((item) => `c.${quoteIdentifier(item.column)} AS ${quoteIdentifier(item.alias)}`),
  ).join(', ');
  const result = await client.query(`
    SELECT DISTINCT ${projection}
    FROM classes c
    INNER JOIN classes_tenant_lnk l ON l.class_id = c.id
    WHERE l.tenant_id = $1
    ORDER BY c.id
  `, [tenantId]);
  return result.rows || [];
}

async function countPreserved(client, tenantId) {
  const tenantCodeOutside = await client.query(`
    SELECT COUNT(DISTINCT c.id)::int AS count
    FROM classes c
    INNER JOIN classes_tenant_lnk l ON l.class_id = c.id
    WHERE l.tenant_id <> $1
  `, [tenantId]);
  const learners = await countWhere(
    client,
    'learners',
    'INNER JOIN learners_tenant_lnk l ON l.learner_id = learners.id WHERE l.tenant_id = $1',
    [tenantId],
  );
  const teachers = await client.query(`
    SELECT COUNT(DISTINCT user_id)::int AS count
    FROM (
      SELECT main_teacher.user_id
      FROM classes_main_teacher_lnk main_teacher
      INNER JOIN classes_tenant_lnk class_tenant ON class_tenant.class_id = main_teacher.class_id
      WHERE class_tenant.tenant_id = $1
      UNION ALL
      SELECT teacher.user_id
      FROM class_teacher_assignments_teacher_lnk teacher
      INNER JOIN class_teacher_assignments_tenant_lnk assignment_tenant
        ON assignment_tenant.class_teacher_assignment_id = teacher.class_teacher_assignment_id
      WHERE assignment_tenant.tenant_id = $1
    ) linked
  `, [tenantId]);
  return {
    learners,
    teacherUsers: Number(teachers.rows?.[0]?.count || 0),
    classesOutsideTenant: Number(tenantCodeOutside.rows?.[0]?.count || 0),
  };
}

async function inspectCrossTenantRelations(client, classIds, tenantId) {
  const issues = [];
  if (!classIds.length) return issues;
  const relationChecks = [
    ['classes_tenant_lnk', 'class_id', 'Class tenant link'],
    ['enrollments_class_lnk', 'enrollment_id', 'Enrollment class link'],
    ['class_sessions_class_lnk', 'class_session_id', 'Class session link'],
    ['class_teacher_assignments_class_lnk', 'class_teacher_assignment_id', 'Teacher assignment link'],
  ];
  for (const [linkTable, entityColumn, label] of relationChecks) {
    if (!(await tableExists(client, linkTable))) continue;
    const relationTable = linkTable.replace('_class_lnk', '');
    const tenantLinkTable = `${relationTable}_tenant_lnk`;
    if (!(await tableExists(client, tenantLinkTable))) continue;
    const result = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM ${quoteIdentifier(linkTable)} class_link
       INNER JOIN ${quoteIdentifier(tenantLinkTable)} tenant_link
         ON tenant_link.${quoteIdentifier(entityColumn)} = class_link.${quoteIdentifier(entityColumn)}
       WHERE class_link.class_id = ANY($1::int[])
         AND tenant_link.tenant_id <> $2`,
      [classIds, tenantId],
    );
    const count = Number(result.rows?.[0]?.count || 0);
    if (count) issues.push({ type: label, count });
  }
  return issues;
}

async function inspectAssignments(client, classIds, sessionIds) {
  if (!classIds.length || !(await tableExists(client, 'assignments'))) {
    return { assignments: 0, tasks: 0, progress: 0, submissions: 0, submissionItems: 0 };
  }
  const assignments = await client.query(`
    SELECT DISTINCT a.id
    FROM assignments a
    INNER JOIN assignments_class_lnk ac ON ac.assignment_id = a.id
    WHERE ac.class_id = ANY($1::int[])
       OR (array_length($2::int[], 1) IS NOT NULL AND EXISTS (
         SELECT 1 FROM assignments_class_session_lnk ascl
         WHERE ascl.assignment_id = a.id AND ascl.class_session_id = ANY($2::int[])
       ))
  `, [classIds, sessionIds]);
  const assignmentIds = (assignments.rows || []).map((row) => Number(row.id));
  if (!assignmentIds.length) {
    return { assignments: 0, tasks: 0, progress: 0, submissions: 0, submissionItems: 0 };
  }
  const ids = assignmentIds;
  const taskRows = await tableExists(client, 'assignment_tasks_assignment_lnk')
    ? await client.query(`
        SELECT DISTINCT assignment_task_id
        FROM assignment_tasks_assignment_lnk
        WHERE assignment_id = ANY($1::int[])
      `, [ids])
    : { rows: [] };
  const taskIds = taskRows.rows.map((row) => Number(row.assignment_task_id)).filter(Boolean);
  let progress = 0;
  let submissions = 0;
  let submissionItems = 0;
  if (taskIds.length) {
    if (await tableExists(client, 'assignment_task_learner_progresses_assignment_task_lnk')) {
      progress = (await client.query(
        `SELECT COUNT(*)::int count FROM assignment_task_learner_progresses_assignment_task_lnk WHERE assignment_task_id = ANY($1::int[])`,
        [taskIds],
      )).rows[0]?.count || 0;
    }
    if (await tableExists(client, 'assignment_submissions_assignment_task_lnk')) {
      const submissionRows = await client.query(
        `SELECT DISTINCT assignment_submission_id id FROM assignment_submissions_assignment_task_lnk WHERE assignment_task_id = ANY($1::int[])`,
        [taskIds],
      );
      const submissionIds = submissionRows.rows.map((row) => Number(row.id));
      submissions = submissionIds.length;
      if (submissionIds.length && await tableExists(client, 'assignment_submission_items_assignment_submission_lnk')) {
        submissionItems = Number((await client.query(
          `SELECT COUNT(*)::int count FROM assignment_submission_items_assignment_submission_lnk WHERE assignment_submission_id = ANY($1::int[])`,
          [submissionIds],
        )).rows[0]?.count || 0);
      }
    }
  }
  return {
    assignments: assignmentIds.length,
    tasks: taskIds.length,
    progress: Number(progress),
    submissions,
    submissionItems,
  };
}

async function findInboundDependencies(client, tables) {
  const result = {};
  for (const table of tables) {
    const rows = await client.query(`
      SELECT DISTINCT dependent.relname AS table_name,
        pg_get_constraintdef(c.oid) AS constraint_def
      FROM pg_constraint c
      JOIN pg_class referenced ON referenced.oid = c.confrelid
      JOIN pg_class dependent ON dependent.oid = c.conrelid
      WHERE c.contype = 'f' AND referenced.relname = $1
      ORDER BY dependent.relname
    `, [table]);
    result[table] = rows.rows || [];
  }
  return result;
}

async function buildPlan(client, tenantId) {
  await ensureSupportedSchema(client);
  const tenant = await client.query('SELECT id, code, name FROM tenants WHERE id = $1', [tenantId]);
  const classes = await listTenantClassIds(client, tenantId);
  const classIds = classes.map((row) => Number(row.id));
  const sessions = classIds.length
    ? await client.query(`
        SELECT DISTINCT cs.id
        FROM class_sessions cs
        INNER JOIN class_sessions_class_lnk l ON l.class_session_id = cs.id
        WHERE l.class_id = ANY($1::int[])
      `, [classIds])
    : { rows: [] };
  const sessionIds = sessions.rows.map((row) => Number(row.id));
  const enrollments = classIds.length
    ? await client.query(`SELECT DISTINCT e.id FROM enrollments e INNER JOIN enrollments_class_lnk l ON l.enrollment_id = e.id WHERE l.class_id = ANY($1::int[])`, [classIds])
    : { rows: [] };
  const teacherAssignments = classIds.length
    ? await client.query(`SELECT DISTINCT a.id FROM class_teacher_assignments a INNER JOIN class_teacher_assignments_class_lnk l ON l.class_teacher_assignment_id = a.id WHERE l.class_id = ANY($1::int[])`, [classIds])
    : { rows: [] };
  const attendances = sessionIds.length
    ? await client.query(`SELECT DISTINCT a.id FROM class_session_attendances a INNER JOIN class_session_attendances_class_session_lnk l ON l.class_session_attendance_id = a.id WHERE l.class_session_id = ANY($1::int[])`, [sessionIds])
    : { rows: [] };

  const assignments = await inspectAssignments(client, classIds, sessionIds);
  const crossTenantIssues = await inspectCrossTenantRelations(client, classIds, tenantId);
  const inboundDependencies = await findInboundDependencies(client, [
    'classes',
    'enrollments',
    'class_sessions',
    'class_session_attendances',
    'class_teacher_assignments',
  ]);
  const blockers = [];
  if (assignments.assignments > 0) {
    blockers.push({
      type: 'assignment_data_requires_owner_decision',
      message: 'Class scope contains Assignment or learning-result data; cleanup is blocked.',
      counts: assignments,
    });
  }
  if (crossTenantIssues.length) {
    blockers.push({ type: 'cross_tenant_relations', message: 'Cross-tenant relations were found inside target class scope.', counts: crossTenantIssues });
  }

  return {
    tenant: tenant.rows[0],
    ids: {
      classIds,
      enrollmentIds: enrollments.rows.map((row) => Number(row.id)),
      sessionIds,
      attendanceIds: attendances.rows.map((row) => Number(row.id)),
      teacherAssignmentIds: teacherAssignments.rows.map((row) => Number(row.id)),
    },
    counts: {
      classes: classIds.length,
      enrollments: enrollments.rows.length,
      classSessions: sessionIds.length,
      attendances: attendances.rows.length,
      teacherAssignments: teacherAssignments.rows.length,
      schedules: sessionIds.length,
      assignments,
    },
    classes,
    preserved: await countPreserved(client, tenantId),
    crossTenantIssues,
    inboundDependencies,
    blockers,
  };
}

async function deleteIds(client, table, idColumn, ids) {
  if (!ids.length || !(await tableExists(client, table))) return 0;
  const result = await client.query(
    `DELETE FROM ${quoteIdentifier(table)} WHERE ${quoteIdentifier(idColumn)} = ANY($1::int[])`,
    [ids],
  );
  return result.rowCount || 0;
}

async function deleteTenantClasses(client, plan, options = {}) {
  const buildPlanFn = typeof options.buildPlanFn === 'function' ? options.buildPlanFn : buildPlan;
  await client.query('BEGIN');
  try {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('cogi-tenant-class-cleanup'), $1)`, [Number(plan.tenant.id)]);
    const refreshed = await buildPlanFn(client, Number(plan.tenant.id));
    if (refreshed.blockers.length) {
      throw new Error(`Cleanup blocked: ${JSON.stringify(refreshed.blockers)}`);
    }
    if (refreshed.ids.classIds.sort().join(',') !== plan.ids.classIds.sort().join(',')) {
      throw new Error('Class scope changed after dry-run; aborting.');
    }

    const deleted = {};
    deleted.attendances = await deleteIds(client, 'class_session_attendances', 'id', refreshed.ids.attendanceIds);
    deleted.teacherAssignments = await deleteIds(client, 'class_teacher_assignments', 'id', refreshed.ids.teacherAssignmentIds);
    deleted.enrollments = await deleteIds(client, 'enrollments', 'id', refreshed.ids.enrollmentIds);
    deleted.classSessions = await deleteIds(client, 'class_sessions', 'id', refreshed.ids.sessionIds);
    deleted.classes = await deleteIds(client, 'classes', 'id', refreshed.ids.classIds);
    await client.query('COMMIT');
    return deleted;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const args = parseArgs(rawArgs);
  const interactive = !args.tenantCode && !args.execute && !rawArgs.includes('--dry-run');
  if (!args.tenantCode) {
    if (!interactive || !hasInteractiveTerminal()) {
      throw new Error('--tenant-code is required. Run in an interactive terminal to be prompted, or pass --tenant-code.');
    }
    args.tenantCode = await requestTenantCode();
  }
  if (!['local', 'production'].includes(args.targetEnv)) throw new Error('--target-env must be local or production.');
  if (args.targetEnv === 'production' && !args.allowProduction) throw new Error('Production cleanup requires --allow-production.');
  const config = resolveConfig();
  if (!['postgres', 'postgresql', 'pg', ''].includes(config.databaseClient)) {
    throw new Error(`Unsupported DATABASE_CLIENT=${config.databaseClient || 'undefined'}. PostgreSQL is required.`);
  }
  const client = new Client(config.connection);
  await client.connect();
  try {
    const tenantResult = await client.query('SELECT id, code, name FROM tenants WHERE LOWER(code) = $1', [args.tenantCode]);
    if (tenantResult.rows.length !== 1) throw new Error(`Tenant not found or not unique: ${args.tenantCode}`);
    const plan = await buildPlan(client, Number(tenantResult.rows[0].id));
    const report = {
      mode: args.execute ? 'execute' : 'dry-run',
      targetEnv: args.targetEnv,
      database: { name: config.databaseName, host: config.host, port: config.port, user: config.user },
      tenant: plan.tenant,
      classes: plan.classes,
      counts: plan.counts,
      preserved: plan.preserved,
      crossTenantIssues: plan.crossTenantIssues,
      inboundDependencies: plan.inboundDependencies,
      blockers: plan.blockers,
    };
    console.log(JSON.stringify(report, null, 2));
    if (plan.blockers.length) {
      throw new Error(`Cleanup blocked by ${plan.blockers.length} safety issue(s).`);
    }
    if (interactive) {
      const confirmation = await requestDestructiveConfirmation({
        tenantCode: plan.tenant.code,
        databaseName: config.databaseName,
      });
      args.execute = true;
      args.confirmTenant = confirmation.tenantCode;
      args.confirmDatabase = confirmation.databaseName;
      args.backupConfirmed = confirmation.backupConfirmed;
    }
    if (!args.execute) return;
    if (args.confirmTenant !== args.tenantCode) {
      throw new Error('--confirm-tenant must exactly match --tenant-code.');
    }
    if (!args.confirmDatabase || args.confirmDatabase !== config.databaseName) {
      throw new Error('--confirm-database must exactly match the connected database name.');
    }
    if (!args.backupConfirmed) {
      throw new Error('Execution requires --confirm-backup-verified after a database backup has been created and checked.');
    }
    if (args.targetEnv === 'production' && !args.allowProduction) {
      throw new Error('Production execution requires --allow-production.');
    }
    const deleted = await deleteTenantClasses(client, plan);
    console.log(JSON.stringify({ mode: 'execute', deleted, postCleanup: await buildPlan(client, Number(plan.tenant.id)) }, null, 2));
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  resolveConfig,
  buildPlan,
  deleteTenantClasses,
  hasInteractiveTerminal,
  ensureSupportedSchema,
  listTenantClassIds,
  getTableColumns,
};
