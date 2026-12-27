function isPostgres(knex) {
  const client = String(knex?.client?.config?.client || '').toLowerCase();
  return client.includes('pg') || client.includes('postgres');
}

async function hasTable(knex, tableName) {
  return knex.schema.hasTable(tableName);
}

module.exports = {
  async up(knex) {
    if (!await hasTable(knex, 'storage_resource_groups')) {
      await knex.schema.createTable('storage_resource_groups', (table) => {
        table.bigIncrements('id').primary();
        table.string('code', 64).notNullable().unique();
        table.string('name', 255).notNullable();
        table.bigInteger('provider_upload_bandwidth_bps').notNullable().defaultTo(1_600_000);
        table.bigInteger('provider_download_bandwidth_bps').notNullable().defaultTo(1_600_000);
        table.bigInteger('configured_upload_limit_bps').notNullable().defaultTo(100_000);
        table.bigInteger('configured_download_limit_bps').notNullable().defaultTo(150_000);
        table.integer('upload_concurrency').notNullable().defaultTo(1);
        table.integer('download_concurrency').notNullable().defaultTo(3);
        table.integer('aggregate_concurrency').notNullable().defaultTo(4);
        table.integer('request_rate_per_second').notNullable().defaultTo(5);
        table.boolean('adaptive_enabled').notNullable().defaultTo(true);
        table.bigInteger('minimum_adaptive_upload_bps').notNullable().defaultTo(25_000);
        table.bigInteger('minimum_adaptive_download_bps').notNullable().defaultTo(25_000);
        table.decimal('adaptive_decrease_factor', 10, 4).notNullable().defaultTo(0.5);
        table.bigInteger('adaptive_increase_step_bps').notNullable().defaultTo(25_000);
        table.integer('initial_circuit_cooldown_seconds').notNullable().defaultTo(60);
        table.integer('maximum_circuit_cooldown_seconds').notNullable().defaultTo(900);
        table.boolean('sync_worker_enabled').nullable();
        table.integer('revision').notNullable().defaultTo(1);
        table.boolean('is_active').notNullable().defaultTo(true);
        table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
        table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
      });
    }

    if (!await hasTable(knex, 'storage_resource_group_audits')) {
      await knex.schema.createTable('storage_resource_group_audits', (table) => {
        table.bigIncrements('id').primary();
        table.bigInteger('resource_group_id').notNullable();
        table.bigInteger('actor_user_id').nullable();
        table.integer('revision_before').nullable();
        table.integer('revision_after').nullable();
        table.jsonb('before_payload').nullable();
        table.jsonb('after_payload').nullable();
        table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
      });
    }

    if (isPostgres(knex)) {
      await knex.raw('create index if not exists storage_resource_groups_active_idx on storage_resource_groups (is_active, code)');
      await knex.raw('create index if not exists storage_resource_group_audits_group_idx on storage_resource_group_audits (resource_group_id, created_at desc)');
    }

    const existing = await knex('storage_resource_groups').where({ code: 'default' }).first();
    if (!existing) {
      await knex('storage_resource_groups').insert({
        code: 'default',
        name: 'Default Viettel S3 Resource Group',
      });
    }
  },

  async down(knex) {
    if (isPostgres(knex)) {
      await knex.raw('drop index if exists storage_resource_groups_active_idx');
      await knex.raw('drop index if exists storage_resource_group_audits_group_idx');
    }
    if (await hasTable(knex, 'storage_resource_group_audits')) {
      await knex.schema.dropTable('storage_resource_group_audits');
    }
    if (await hasTable(knex, 'storage_resource_groups')) {
      await knex.schema.dropTable('storage_resource_groups');
    }
  },
};

