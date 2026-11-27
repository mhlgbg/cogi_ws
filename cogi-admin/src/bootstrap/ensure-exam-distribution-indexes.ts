async function hasTable(knex: any, tableName: string) {
  try {
    return await knex.schema.hasTable(tableName);
  } catch {
    return false;
  }
}

async function hasColumn(knex: any, tableName: string, columnName: string) {
  try {
    return await knex.schema.hasColumn(tableName, columnName);
  } catch {
    return false;
  }
}

export async function ensureExamDistributionDatabaseIndexes(strapi: any) {
  const knex = strapi.db.connection;
  const tableName = 'session_exam_assignments';
  if (!(await hasTable(knex, tableName)) || !(await hasColumn(knex, tableName, 'distribution_key'))) return;

  const client = String(knex?.client?.config?.client || '').toLowerCase();
  if (client.includes('pg')) {
    await knex.raw(
      'create unique index if not exists session_exam_assignments_distribution_key_uq on session_exam_assignments ("distribution_key")',
    );
  } else {
    try {
      await knex.schema.alterTable(tableName, (table: any) => {
        table.unique(['distribution_key'], 'session_exam_assignments_distribution_key_uq');
      });
    } catch {
      // Ignore duplicate index attempts on SQLite development databases.
    }
  }

  const attemptTable = 'assessment_attempts';
  if (await hasTable(knex, attemptTable) && await hasColumn(knex, attemptTable, 'source_ref')) {
    if (client.includes('pg')) {
      await knex.raw(
        'create unique index if not exists assessment_attempts_exam_session_source_ref_uq on assessment_attempts ("source_ref") where "source_ref" like \'exam-session:%\'',
      );
    }
  }

  const grantTable = 'exam_retry_grants';
  if (await hasTable(knex, grantTable) && await hasColumn(knex, grantTable, 'grant_key')) {
    if (client.includes('pg')) {
      await knex.raw(
        'create unique index if not exists exam_retry_grants_grant_key_uq on exam_retry_grants ("grant_key")',
      );
    }
  }
}
