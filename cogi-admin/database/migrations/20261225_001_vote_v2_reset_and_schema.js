function isPostgres(knex) {
  const client = String(knex && knex.client && knex.client.config && knex.client.config.client || '').toLowerCase();
  return client.includes('pg') || client.includes('postgres');
}

async function hasTable(knex, tableName) {
  return knex.schema.hasTable(tableName);
}

async function hasColumn(knex, tableName, columnName) {
  return knex.schema.hasColumn(tableName, columnName);
}

async function hasConstraint(knex, tableName, constraintName) {
  const result = await knex.raw(
    `
      select c.conname
      from pg_constraint c
      inner join pg_class t on t.oid = c.conrelid
      inner join pg_namespace n on n.oid = c.connamespace
      where n.nspname = current_schema()
        and t.relname = ?
        and c.conname = ?
      limit 1
    `,
    [tableName, constraintName],
  );
  return Array.isArray(result && result.rows) && result.rows.length > 0;
}

async function dropTableIfExists(knex, tableName) {
  if (await hasTable(knex, tableName)) {
    await knex.schema.dropTable(tableName);
  }
}

async function dropConstraintIfExists(knex, tableName, constraintName) {
  if (!(await hasTable(knex, tableName))) return;
  if (!(await hasConstraint(knex, tableName, constraintName))) return;
  await knex.raw('alter table ?? drop constraint ??', [tableName, constraintName]);
}

async function tableHasRows(knex, tableName) {
  if (!(await hasTable(knex, tableName))) return false;
  const result = await knex.raw('select exists(select 1 from ?? limit 1) as has_rows', [tableName]);
  const row = Array.isArray(result && result.rows) ? result.rows[0] : null;
  return Boolean(row && row.has_rows);
}

async function isVoteV2SchemaReady(knex) {
  const requiredTables = ['vote_campaigns', 'vote_categories', 'vote_options', 'vote_ballot_drafts'];
  for (const tableName of requiredTables) {
    if (!(await hasTable(knex, tableName))) return false;
  }

  const requiredColumns = [
    ['vote_campaigns', 'completion_policy'],
    ['vote_campaigns', 'config_revision'],
    ['vote_options', 'category_id'],
  ];
  for (const item of requiredColumns) {
    const tableName = item[0];
    const columnName = item[1];
    if (!(await hasColumn(knex, tableName, columnName))) return false;
  }

  const requiredConstraints = [
    ['vote_categories', 'vote_categories_campaign_fk'],
    ['vote_ballots', 'vote_ballots_source_grant_subject_fk'],
    ['vote_retry_grants', 'vote_retry_grants_consumed_ballot_subject_fk'],
  ];
  for (const item of requiredConstraints) {
    const tableName = item[0];
    const constraintName = item[1];
    if (!(await hasConstraint(knex, tableName, constraintName))) return false;
  }

  return true;
}

async function dropVoteInternalConstraints(knex) {
  const constraints = [
    ['vote_ballots', 'vote_ballots_source_grant_subject_fk'],
    ['vote_retry_grants', 'vote_retry_grants_consumed_ballot_subject_fk'],
    ['vote_ballot_validities', 'vote_ballot_validities_pointer_subject_fk'],
    ['vote_ballot_items', 'vote_ballot_items_ballot_subject_fk'],
    ['vote_ballot_items', 'vote_ballot_items_option_subject_fk'],
    ['vote_ballot_items', 'vote_ballot_items_campaign_subject_fk'],
    ['vote_ballots', 'vote_ballots_campaign_subject_fk'],
    ['vote_retry_grants', 'vote_retry_grants_campaign_subject_fk'],
    ['vote_options', 'vote_options_campaign_subject_fk'],
    ['vote_managers', 'vote_managers_campaign_subject_fk'],
    ['vote_participants', 'vote_participants_campaign_subject_fk'],
    ['vote_ballot_validities', 'vote_ballot_validities_campaign_subject_fk'],
    ['vote_audit_logs', 'vote_audit_logs_campaign_subject_fk'],
    ['vote_categories', 'vote_categories_campaign_fk'],
    ['vote_options', 'vote_options_category_fk'],
    ['vote_options', 'vote_options_campaign_fk'],
    ['vote_managers', 'vote_managers_campaign_fk'],
    ['vote_participants', 'vote_participants_campaign_fk'],
    ['vote_ballot_drafts', 'vote_ballot_drafts_campaign_fk'],
    ['vote_ballots', 'vote_ballots_campaign_fk'],
    ['vote_retry_grants', 'vote_retry_grants_campaign_fk'],
    ['vote_ballot_validities', 'vote_ballot_validities_campaign_fk'],
    ['vote_ballot_items', 'vote_ballot_items_campaign_fk'],
    ['vote_ballot_items', 'vote_ballot_items_category_fk'],
    ['vote_ballot_items', 'vote_ballot_items_option_fk'],
    ['vote_audit_logs', 'vote_audit_logs_campaign_fk'],
  ];

  for (const item of constraints) {
    await dropConstraintIfExists(knex, item[0], item[1]);
  }
}

async function createVoteTables(knex) {
  await knex.schema.createTable('vote_campaigns', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.string('name', 255).notNullable();
    table.text('description').nullable();
    table.string('completion_policy', 32).notNullable().defaultTo('ALL_REQUIRED');

    table.string('vote_type', 32).nullable();
    table.integer('min_selections').nullable();
    table.integer('max_selections').nullable();
    table.integer('rank_count').nullable();
    table.jsonb('rank_score_config').nullable();

    table.string('campaign_status', 32).notNullable().defaultTo('DRAFT');
    table.string('open_mode', 32).notNullable().defaultTo('MANUAL');
    table.string('participant_scope_mode', 32).notNullable().defaultTo('ALL_TENANT');
    table.boolean('result_published').notNullable().defaultTo(false);
    table.boolean('identity_detail_published').notNullable().defaultTo(false);
    table.timestamp('start_at', { useTz: true }).nullable();
    table.timestamp('end_at', { useTz: true }).nullable();
    table.timestamp('core_config_locked_at', { useTz: true }).nullable();
    table.bigInteger('config_revision').notNullable().defaultTo(1);
    table.bigInteger('revision').notNullable().defaultTo(0);
    table.boolean('is_deleted').notNullable().defaultTo(false);
    table.timestamp('deleted_at', { useTz: true }).nullable();
    table.integer('deleted_by').unsigned().nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_categories', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.string('title', 255).notNullable();
    table.text('description').nullable();
    table.integer('sort_order').notNullable().defaultTo(0);
    table.string('vote_type', 32).notNullable();
    table.integer('min_selections').nullable();
    table.integer('max_selections').nullable();
    table.integer('rank_count').nullable();
    table.jsonb('rank_weights').nullable();
    table.boolean('is_required').notNullable().defaultTo(true);
    table.boolean('is_deleted').notNullable().defaultTo(false);
    table.timestamp('deleted_at', { useTz: true }).nullable();
    table.integer('deleted_by').unsigned().nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_options', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.bigInteger('category_id').unsigned().notNullable();
    table.string('code', 64).nullable();
    table.string('title', 255).notNullable();
    table.text('description').nullable();
    table.bigInteger('image_asset_id').unsigned().nullable();
    table.integer('display_order').notNullable().defaultTo(0);
    table.boolean('is_deleted').notNullable().defaultTo(false);
    table.timestamp('deleted_at', { useTz: true }).nullable();
    table.integer('deleted_by').unsigned().nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_managers', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.integer('user_id').unsigned().notNullable();
    table.string('role', 32).notNullable();
    table.string('assignment_status', 32).notNullable().defaultTo('ACTIVE');
    table.integer('assigned_by').unsigned().nullable();
    table.timestamp('assigned_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('revoked_at', { useTz: true }).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_participants', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.integer('user_id').unsigned().notNullable();
    table.string('participant_status', 32).notNullable().defaultTo('ACTIVE');
    table.integer('added_by').unsigned().nullable();
    table.integer('removed_by').unsigned().nullable();
    table.timestamp('added_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('removed_at', { useTz: true }).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_ballot_drafts', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.integer('voter_id').unsigned().notNullable();
    table.bigInteger('draft_revision').notNullable().defaultTo(1);
    table.bigInteger('config_revision').notNullable().defaultTo(1);
    table.jsonb('selections_json').notNullable().defaultTo('{}');
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_ballots', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.integer('voter_id').unsigned().notNullable();
    table.string('invalidation_status', 32).notNullable().defaultTo('ACTIVE');
    table.timestamp('submitted_at', { useTz: true }).notNullable();
    table.timestamp('invalidated_at', { useTz: true }).nullable();
    table.integer('invalidated_by').unsigned().nullable();
    table.text('invalidation_reason').nullable();
    table.bigInteger('source_retry_grant_id').unsigned().nullable();
    table.string('request_idempotency_key', 128).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_retry_grants', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.integer('user_id').unsigned().notNullable();
    table.string('grant_status', 32).notNullable().defaultTo('GRANTED');
    table.text('reason').nullable();
    table.integer('granted_by').unsigned().notNullable();
    table.integer('revoked_by').unsigned().nullable();
    table.bigInteger('consumed_by_ballot_id').unsigned().nullable();
    table.timestamp('granted_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('revoked_at', { useTz: true }).nullable();
    table.timestamp('consumed_at', { useTz: true }).nullable();
    table.string('consume_tx_id', 64).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_ballot_validities', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.integer('voter_id').unsigned().notNullable();
    table.bigInteger('valid_ballot_id').unsigned().nullable();
    table.boolean('has_historical_ballot').notNullable().defaultTo(false);
    table.bigInteger('revision').notNullable().defaultTo(0);
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_ballot_items', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.bigInteger('ballot_id').unsigned().notNullable();
    table.bigInteger('category_id').unsigned().notNullable();
    table.bigInteger('option_id').unsigned().notNullable();
    table.integer('rank_position').nullable();
    table.decimal('score_applied', 10, 2).notNullable();
    table.integer('selection_order').nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('vote_audit_logs', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.integer('actor_user_id').unsigned().notNullable();
    table.string('action_type', 64).notNullable();
    table.string('target_type', 64).notNullable();
    table.string('target_id', 64).notNullable();
    table.text('reason').nullable();
    table.jsonb('before_data').nullable();
    table.jsonb('after_data').nullable();
    table.jsonb('metadata').nullable();
    table.timestamp('occurred_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
}

async function createVoteConstraints(knex) {
  await knex.raw("alter table vote_campaigns add constraint vote_campaigns_status_ck check (campaign_status in ('DRAFT','OPEN','CLOSED'))");
  await knex.raw("alter table vote_campaigns add constraint vote_campaigns_vote_type_ck check (vote_type is null or vote_type in ('SINGLE','MULTIPLE','RANKED'))");
  await knex.raw("alter table vote_campaigns add constraint vote_campaigns_completion_policy_ck check (completion_policy in ('ALL_REQUIRED','ALLOW_PARTIAL'))");
  await knex.raw("alter table vote_campaigns add constraint vote_campaigns_participant_scope_ck check (participant_scope_mode in ('ALL_TENANT','ASSIGNED'))");

  await knex.raw("alter table vote_categories add constraint vote_categories_vote_type_ck check (vote_type in ('SINGLE','MULTIPLE','RANKED'))");

  await knex.raw('create unique index vote_campaigns_id_tenant_uq on vote_campaigns (id, tenant_id)');
  await knex.raw('create unique index vote_categories_id_tenant_campaign_uq on vote_categories (id, tenant_id, campaign_id)');
  await knex.raw('create unique index vote_options_id_tenant_campaign_category_uq on vote_options (id, tenant_id, campaign_id, category_id)');
  await knex.raw('create unique index vote_ballots_id_tenant_campaign_voter_uq on vote_ballots (id, tenant_id, campaign_id, voter_id)');
  await knex.raw('create unique index vote_retry_grants_id_subject_uq on vote_retry_grants (id, tenant_id, campaign_id, user_id)');

  await knex.raw('alter table vote_categories add constraint vote_categories_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_options add constraint vote_options_category_fk foreign key (category_id, tenant_id, campaign_id) references vote_categories (id, tenant_id, campaign_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_options add constraint vote_options_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_managers add constraint vote_managers_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_participants add constraint vote_participants_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_ballot_drafts add constraint vote_ballot_drafts_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_ballots add constraint vote_ballots_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_retry_grants add constraint vote_retry_grants_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_ballot_validities add constraint vote_ballot_validities_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_ballot_items add constraint vote_ballot_items_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_ballot_items add constraint vote_ballot_items_category_fk foreign key (category_id, tenant_id, campaign_id) references vote_categories (id, tenant_id, campaign_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_ballot_items add constraint vote_ballot_items_option_fk foreign key (option_id, tenant_id, campaign_id, category_id) references vote_options (id, tenant_id, campaign_id, category_id) on update cascade on delete restrict');
  await knex.raw('alter table vote_audit_logs add constraint vote_audit_logs_campaign_fk foreign key (campaign_id, tenant_id) references vote_campaigns (id, tenant_id) on update cascade on delete restrict');

  await knex.raw("alter table vote_ballots add constraint vote_ballots_invalidation_status_ck check (invalidation_status in ('ACTIVE','INVALIDATED'))");
  await knex.raw("alter table vote_retry_grants add constraint vote_retry_grants_status_ck check (grant_status in ('GRANTED','CONSUMED','REVOKED'))");

  await knex.raw("create unique index vote_managers_active_uq on vote_managers (tenant_id, campaign_id, user_id) where assignment_status='ACTIVE'");
  await knex.raw("create unique index vote_managers_creator_single_uq on vote_managers (tenant_id, campaign_id) where assignment_status='ACTIVE' and role='CREATOR'");
  await knex.raw("create unique index vote_participants_active_uq on vote_participants (tenant_id, campaign_id, user_id) where participant_status='ACTIVE'");
  await knex.raw("create unique index vote_retry_grants_open_uq on vote_retry_grants (tenant_id, campaign_id, user_id) where grant_status='GRANTED'");
  await knex.raw('create unique index vote_ballot_validities_subject_uq on vote_ballot_validities (tenant_id, campaign_id, voter_id)');
  await knex.raw('create unique index vote_ballot_items_ballot_option_uq on vote_ballot_items (tenant_id, ballot_id, option_id)');
  await knex.raw('create unique index vote_ballot_items_ballot_rank_uq on vote_ballot_items (tenant_id, ballot_id, category_id, rank_position) where rank_position is not null');
  await knex.raw('create unique index vote_ballot_drafts_subject_uq on vote_ballot_drafts (tenant_id, campaign_id, voter_id)');

  await knex.raw('create index vote_categories_scope_idx on vote_categories (tenant_id, campaign_id, is_deleted, sort_order, id)');
  await knex.raw('create index vote_options_scope_idx on vote_options (tenant_id, campaign_id, category_id, is_deleted, display_order, id)');
  await knex.raw('create index vote_ballots_scope_idx on vote_ballots (tenant_id, campaign_id, voter_id, submitted_at desc)');
  await knex.raw('create index vote_audit_scope_idx on vote_audit_logs (tenant_id, campaign_id, occurred_at desc)');

  await knex.raw('alter table vote_ballot_validities add constraint vote_ballot_validities_pointer_subject_fk foreign key (valid_ballot_id, tenant_id, campaign_id, voter_id) references vote_ballots (id, tenant_id, campaign_id, voter_id) on update cascade on delete set null');
  await knex.raw('alter table vote_retry_grants add constraint vote_retry_grants_consumed_ballot_subject_fk foreign key (consumed_by_ballot_id, tenant_id, campaign_id, user_id) references vote_ballots (id, tenant_id, campaign_id, voter_id) on update cascade on delete set null');
  await knex.raw('alter table vote_ballots add constraint vote_ballots_source_grant_subject_fk foreign key (source_retry_grant_id, tenant_id, campaign_id, voter_id) references vote_retry_grants (id, tenant_id, campaign_id, user_id) on update cascade on delete restrict');
}

module.exports = {
  async up(knex) {
    if (!isPostgres(knex)) {
      throw new Error('[vote v2 migration] PostgreSQL is required');
    }

    if (await isVoteV2SchemaReady(knex)) {
      return;
    }

    const voteTables = [
      'vote_ballot_items',
      'vote_ballot_validities',
      'vote_ballot_drafts',
      'vote_audit_logs',
      'vote_managers',
      'vote_participants',
      'vote_options',
      'vote_categories',
      'vote_ballots',
      'vote_retry_grants',
      'vote_campaigns',
    ];

    let hasLegacyVoteData = false;
    for (const tableName of voteTables) {
      if (await tableHasRows(knex, tableName)) {
        hasLegacyVoteData = true;
        break;
      }
    }

    if (hasLegacyVoteData) {
      const hasVoteCampaignConfigRevision = await hasColumn(knex, 'vote_campaigns', 'config_revision');
      const hasVoteCategoriesTable = await hasTable(knex, 'vote_categories');
      const hasVoteOptionCategory = await hasColumn(knex, 'vote_options', 'category_id');
      const looksLikeVoteV2Data = hasVoteCampaignConfigRevision && hasVoteCategoriesTable && hasVoteOptionCategory;
      if (looksLikeVoteV2Data) {
        throw new Error('[vote v2 migration] Refusing destructive reset because existing Vote data appears to be Vote v2. Run a manual data migration instead.');
      }
    }

    await dropVoteInternalConstraints(knex);

    for (const tableName of voteTables) {
      await dropTableIfExists(knex, tableName);
    }

    await createVoteTables(knex);
    await createVoteConstraints(knex);
  },

  async down(knex) {
    if (!isPostgres(knex)) return;
    await dropVoteInternalConstraints(knex);
    const tables = [
      'vote_ballot_items',
      'vote_ballot_validities',
      'vote_ballot_drafts',
      'vote_audit_logs',
      'vote_managers',
      'vote_participants',
      'vote_options',
      'vote_categories',
      'vote_ballots',
      'vote_retry_grants',
      'vote_campaigns',
    ];
    for (const tableName of tables) {
      await dropTableIfExists(knex, tableName);
    }
  },
};

