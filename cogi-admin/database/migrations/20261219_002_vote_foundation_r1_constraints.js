function isPostgres(knex) {
  const client = String(knex?.client?.config?.client || '').toLowerCase();
  return client.includes('pg') || client.includes('postgres');
}

async function hasTable(knex, tableName) {
  return knex.schema.hasTable(tableName);
}

async function hasColumn(knex, tableName, columnName) {
  return knex.schema.hasColumn(tableName, columnName);
}

async function requireTableColumns(knex, tableName, columns) {
  if (!(await hasTable(knex, tableName))) {
    throw new Error(`[vote r1 migration] Missing required table: ${tableName}`);
  }
  for (const columnName of columns) {
    if (!(await hasColumn(knex, tableName, columnName))) {
      throw new Error(`[vote r1 migration] Missing required column: ${tableName}.${columnName}`);
    }
  }
}

async function addConstraintIfMissing(knex, constraintName, sql) {
  const result = await knex.raw(
    'select pg_get_constraintdef(c.oid) as definition from pg_constraint c join pg_namespace n on n.oid = c.connamespace where c.conname = ? and n.nspname = current_schema()',
    [constraintName],
  );
  const row = Array.isArray(result?.rows) ? result.rows[0] : null;
  if (row) {
    const definition = String(row.definition || '');
    const upper = definition.toUpperCase();
    if (constraintName.endsWith('_ck') && !upper.includes('CHECK')) {
      throw new Error(`[vote r1 migration] Constraint ${constraintName} is not a check constraint: ${definition}`);
    }
    if (constraintName.endsWith('_fk') && !upper.includes('FOREIGN KEY')) {
      throw new Error(`[vote r1 migration] Constraint ${constraintName} is not a foreign key: ${definition}`);
    }
    if (constraintName.endsWith('_fk')) {
      const normalize = (value) => String(value).toLowerCase().replace(/[\s"]/g, '').replace(/`/g, '');
      const expectedMatch = sql.match(/foreign key\s*\(([^)]+)\)\s*references\s+([\w]+)\s*\(([^)]+)\)/i);
      const actualMatch = definition.match(/foreign key\s*\(([^)]+)\)\s*references\s+([\w]+)\s*\(([^)]+)\)/i);
      if (!expectedMatch || !actualMatch ||
          normalize(expectedMatch[1]) !== normalize(actualMatch[1]) ||
          normalize(expectedMatch[2]) !== normalize(actualMatch[2]) ||
          normalize(expectedMatch[3]) !== normalize(actualMatch[3])) {
        throw new Error(`[vote r1 migration] Constraint ${constraintName} has unexpected foreign-key definition: ${definition}`);
      }
    }
    if (!definition) {
      throw new Error(`[vote r1 migration] Constraint ${constraintName} has no definition`);
    }
    return;
  }
  await knex.raw(`alter table ${sql}`);
}

async function verifyConstraint(knex, constraintName) {
  const result = await knex.raw(
    'select c.conname from pg_constraint c join pg_namespace n on n.oid = c.connamespace where c.conname = ? and n.nspname = current_schema()',
    [constraintName],
  );
  if (!Array.isArray(result?.rows) || result.rows.length !== 1) {
    throw new Error(`[vote r1 migration] Required constraint missing: ${constraintName}`);
  }
}

module.exports = {
  async up(knex) {
    if (!isPostgres(knex)) {
      throw new Error('[vote r1 migration] PostgreSQL is required');
    }

    await requireTableColumns(knex, 'vote_campaigns', ['id', 'tenant_id', 'campaign_status']);
    await requireTableColumns(knex, 'vote_managers', ['id', 'tenant_id', 'campaign_id', 'user_id', 'assignment_status']);
    await requireTableColumns(knex, 'vote_participants', ['id', 'tenant_id', 'campaign_id', 'user_id', 'participant_status']);
    await requireTableColumns(knex, 'vote_options', ['id', 'tenant_id', 'campaign_id', 'is_deleted']);
    await requireTableColumns(knex, 'vote_ballots', ['id', 'tenant_id', 'campaign_id', 'voter_id', 'source_retry_grant_id', 'invalidation_status']);
    await requireTableColumns(knex, 'vote_retry_grants', ['id', 'tenant_id', 'campaign_id', 'user_id', 'grant_status', 'consumed_by_ballot_id']);
    await requireTableColumns(knex, 'vote_ballot_validities', ['tenant_id', 'campaign_id', 'voter_id', 'valid_ballot_id']);
    await requireTableColumns(knex, 'vote_ballot_items', ['tenant_id', 'campaign_id', 'ballot_id', 'option_id', 'rank_position']);
    await requireTableColumns(knex, 'vote_audit_logs', ['tenant_id', 'campaign_id', 'actor_user_id']);

    await knex.raw('create unique index if not exists vote_campaigns_id_tenant_uq on vote_campaigns (id, tenant_id)');
    await knex.raw('create unique index if not exists vote_ballot_items_ballot_rank_uq on vote_ballot_items (tenant_id, ballot_id, rank_position) where rank_position is not null');

    await addConstraintIfMissing(
      knex,
      'vote_campaigns_tenant_fk',
      'vote_campaigns add constraint vote_campaigns_tenant_fk foreign key (tenant_id) references tenants (id) on update cascade on delete restrict',
    );

    const childConstraints = [
      ['vote_managers', 'vote_managers_campaign_subject_fk', 'vote_managers add constraint vote_managers_campaign_subject_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict'],
      ['vote_participants', 'vote_participants_campaign_subject_fk', 'vote_participants add constraint vote_participants_campaign_subject_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict'],
      ['vote_options', 'vote_options_campaign_subject_fk', 'vote_options add constraint vote_options_campaign_subject_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict'],
      ['vote_ballots', 'vote_ballots_campaign_subject_fk', 'vote_ballots add constraint vote_ballots_campaign_subject_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict'],
      ['vote_retry_grants', 'vote_retry_grants_campaign_subject_fk', 'vote_retry_grants add constraint vote_retry_grants_campaign_subject_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict'],
      ['vote_ballot_validities', 'vote_ballot_validities_campaign_subject_fk', 'vote_ballot_validities add constraint vote_ballot_validities_campaign_subject_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict'],
      ['vote_ballot_items', 'vote_ballot_items_campaign_subject_fk', 'vote_ballot_items add constraint vote_ballot_items_campaign_subject_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict'],
      ['vote_audit_logs', 'vote_audit_logs_campaign_subject_fk', 'vote_audit_logs add constraint vote_audit_logs_campaign_subject_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict'],
    ];

    for (const [, constraintName, sql] of childConstraints) {
      await addConstraintIfMissing(knex, constraintName, sql);
    }

    await addConstraintIfMissing(
      knex,
      'vote_ballots_source_grant_subject_fk',
      'vote_ballots add constraint vote_ballots_source_grant_subject_fk foreign key (source_retry_grant_id, tenant_id, campaign_id, voter_id) references vote_retry_grants (id, tenant_id, campaign_id, user_id) on update cascade on delete restrict',
    );

    await addConstraintIfMissing(
      knex,
      'vote_retry_grants_status_consistency_ck',
      "vote_retry_grants add constraint vote_retry_grants_status_consistency_ck check ((grant_status = 'GRANTED' and consumed_by_ballot_id is null and consumed_at is null and revoked_at is null) or (grant_status = 'CONSUMED' and consumed_by_ballot_id is not null and consumed_at is not null) or (grant_status = 'REVOKED' and revoked_at is not null))",
    );

    await verifyConstraint(knex, 'vote_campaigns_tenant_fk');
    await verifyConstraint(knex, 'vote_ballot_validities_pointer_subject_fk');
    await verifyConstraint(knex, 'vote_ballot_items_ballot_subject_fk');
    await verifyConstraint(knex, 'vote_ballot_items_option_subject_fk');
    await verifyConstraint(knex, 'vote_retry_grants_consumed_ballot_subject_fk');
    await verifyConstraint(knex, 'vote_ballots_source_grant_subject_fk');
    await verifyConstraint(knex, 'vote_retry_grants_status_consistency_ck');
  },

  async down(knex) {
    if (!isPostgres(knex)) return;
  },
};
