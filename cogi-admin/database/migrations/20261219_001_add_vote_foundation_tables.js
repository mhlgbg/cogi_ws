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

async function createTableIfMissing(knex, tableName, builder) {
  if (await hasTable(knex, tableName)) return;
  await knex.schema.createTable(tableName, builder);
}

async function createIndex(knex, sql) {
  await knex.raw(sql);
}

async function ensureVoteFoundationTables(knex) {
  await createTableIfMissing(knex, 'vote_campaigns', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.string('name', 255).notNullable();
    table.text('description').nullable();
    table.string('vote_type', 32).notNullable();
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
    table.bigInteger('revision').notNullable().defaultTo(0);
    table.boolean('is_deleted').notNullable().defaultTo(false);
    table.timestamp('deleted_at', { useTz: true }).nullable();
    table.integer('deleted_by').unsigned().nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await createTableIfMissing(knex, 'vote_managers', (table) => {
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

  await createTableIfMissing(knex, 'vote_participants', (table) => {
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

  await createTableIfMissing(knex, 'vote_options', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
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

  await createTableIfMissing(knex, 'vote_ballots', (table) => {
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

  await createTableIfMissing(knex, 'vote_retry_grants', (table) => {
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

  await createTableIfMissing(knex, 'vote_ballot_validities', (table) => {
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

  await createTableIfMissing(knex, 'vote_ballot_items', (table) => {
    table.bigIncrements('id').primary();
    table.integer('tenant_id').unsigned().notNullable();
    table.bigInteger('campaign_id').unsigned().notNullable();
    table.bigInteger('ballot_id').unsigned().notNullable();
    table.bigInteger('option_id').unsigned().notNullable();
    table.integer('rank_position').nullable();
    table.decimal('score_applied', 10, 2).notNullable();
    table.integer('selection_order').nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await createTableIfMissing(knex, 'vote_audit_logs', (table) => {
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

async function ensureVoteFoundationConstraints(knex) {
  const isPg = isPostgres(knex);
  if (!isPg) return;

  await createIndex(knex, 'create unique index if not exists vote_ballot_validities_subject_uq on vote_ballot_validities (tenant_id, campaign_id, voter_id)');
  await createIndex(knex, 'create unique index if not exists vote_ballots_id_campaign_subject_uq on vote_ballots (id, tenant_id, campaign_id)');
  await createIndex(knex, 'create unique index if not exists vote_ballots_id_subject_uq on vote_ballots (id, tenant_id, campaign_id, voter_id)');
  await createIndex(knex, 'create unique index if not exists vote_options_id_subject_uq on vote_options (id, tenant_id, campaign_id)');
  await createIndex(knex, 'create unique index if not exists vote_retry_grants_id_subject_uq on vote_retry_grants (id, tenant_id, campaign_id, user_id)');
  await createIndex(knex, "create unique index if not exists vote_retry_grants_open_uq on vote_retry_grants (tenant_id, campaign_id, user_id) where grant_status = 'GRANTED'");
  await createIndex(knex, "create unique index if not exists vote_managers_active_uq on vote_managers (tenant_id, campaign_id, user_id) where assignment_status = 'ACTIVE'");
  await createIndex(knex, "create unique index if not exists vote_managers_creator_single_uq on vote_managers (tenant_id, campaign_id) where assignment_status = 'ACTIVE' and role = 'CREATOR'");
  await createIndex(knex, "create unique index if not exists vote_participants_active_uq on vote_participants (tenant_id, campaign_id, user_id) where participant_status = 'ACTIVE'");
  await createIndex(knex, 'create unique index if not exists vote_ballot_items_ballot_option_uq on vote_ballot_items (tenant_id, ballot_id, option_id)');
  await createIndex(knex, 'create index if not exists vote_campaigns_scope_idx on vote_campaigns (tenant_id, campaign_status, is_deleted)');
  await createIndex(knex, 'create index if not exists vote_ballots_scope_idx on vote_ballots (tenant_id, campaign_id, voter_id, submitted_at desc)');
  await createIndex(knex, 'create index if not exists vote_audit_scope_idx on vote_audit_logs (tenant_id, campaign_id, occurred_at desc)');

  await createIndex(knex, `
    do $$
    begin
      if not exists (
        select 1 from pg_constraint where conname = 'vote_ballot_validities_pointer_subject_fk'
      ) then
        alter table vote_ballot_validities
        add constraint vote_ballot_validities_pointer_subject_fk
        foreign key (valid_ballot_id, tenant_id, campaign_id, voter_id)
        references vote_ballots (id, tenant_id, campaign_id, voter_id)
        on update cascade
        on delete set null;
      end if;
    end $$;
  `);

  await createIndex(knex, `
    do $$
    begin
      if not exists (
        select 1 from pg_constraint where conname = 'vote_ballot_items_ballot_subject_fk'
      ) then
        alter table vote_ballot_items
        add constraint vote_ballot_items_ballot_subject_fk
        foreign key (ballot_id, tenant_id, campaign_id)
        references vote_ballots (id, tenant_id, campaign_id)
        on update cascade
        on delete restrict;
      end if;
    end $$;
  `);

  await createIndex(knex, `
    do $$
    begin
      if not exists (
        select 1 from pg_constraint where conname = 'vote_ballot_items_option_subject_fk'
      ) then
        alter table vote_ballot_items
        add constraint vote_ballot_items_option_subject_fk
        foreign key (option_id, tenant_id, campaign_id)
        references vote_options (id, tenant_id, campaign_id)
        on update cascade
        on delete restrict;
      end if;
    end $$;
  `);

  await createIndex(knex, `
    do $$
    begin
      if not exists (
        select 1 from pg_constraint where conname = 'vote_retry_grants_consumed_ballot_subject_fk'
      ) then
        alter table vote_retry_grants
        add constraint vote_retry_grants_consumed_ballot_subject_fk
        foreign key (consumed_by_ballot_id, tenant_id, campaign_id, user_id)
        references vote_ballots (id, tenant_id, campaign_id, voter_id)
        on update cascade
        on delete set null;
      end if;
    end $$;
  `);

  await createIndex(knex, `
    do $$
    begin
      if not exists (
        select 1 from pg_constraint where conname = 'vote_campaigns_status_ck'
      ) then
        alter table vote_campaigns
        add constraint vote_campaigns_status_ck
        check (campaign_status in ('DRAFT', 'OPEN', 'CLOSED'));
      end if;
      if not exists (
        select 1 from pg_constraint where conname = 'vote_campaigns_participant_scope_ck'
      ) then
        alter table vote_campaigns
        add constraint vote_campaigns_participant_scope_ck
        check (participant_scope_mode in ('ALL_TENANT', 'ASSIGNED'));
      end if;
      if not exists (
        select 1 from pg_constraint where conname = 'vote_campaigns_vote_type_ck'
      ) then
        alter table vote_campaigns
        add constraint vote_campaigns_vote_type_ck
        check (vote_type in ('SINGLE', 'MULTIPLE', 'RANKED'));
      end if;
    end $$;
  `);

  await createIndex(knex, `
    do $$
    begin
      if not exists (
        select 1 from pg_constraint where conname = 'vote_retry_grants_status_ck'
      ) then
        alter table vote_retry_grants
        add constraint vote_retry_grants_status_ck
        check (grant_status in ('GRANTED', 'CONSUMED', 'REVOKED'));
      end if;
      if not exists (
        select 1 from pg_constraint where conname = 'vote_ballots_invalidation_status_ck'
      ) then
        alter table vote_ballots
        add constraint vote_ballots_invalidation_status_ck
        check (invalidation_status in ('ACTIVE', 'INVALIDATED'));
      end if;
    end $$;
  `);
}

module.exports = {
  async up(knex) {
    if (!isPostgres(knex)) {
      throw new Error('[vote foundation migration] PostgreSQL is required');
    }
    await ensureVoteFoundationTables(knex);
    await ensureVoteFoundationConstraints(knex);
  },

  async down(knex) {
    if (!isPostgres(knex)) return;
    const tables = [
      'vote_audit_logs',
      'vote_ballot_items',
      'vote_ballot_validities',
      'vote_retry_grants',
      'vote_ballots',
      'vote_options',
      'vote_participants',
      'vote_managers',
      'vote_campaigns',
    ];

    for (const tableName of tables) {
      if (await hasTable(knex, tableName)) {
        await knex.schema.dropTable(tableName);
      }
    }
  },
};
