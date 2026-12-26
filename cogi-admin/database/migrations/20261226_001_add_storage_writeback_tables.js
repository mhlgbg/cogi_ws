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

async function addColumnIfMissing(knex, tableName, columnName, alter) {
  if (!await hasTable(knex, tableName)) return;
  if (await hasColumn(knex, tableName, columnName)) return;
  await knex.schema.alterTable(tableName, alter);
}

module.exports = {
  async up(knex) {
    await addColumnIfMissing(knex, 'tenant_storages', 'storage_mode', (table) => {
      table.string('storage_mode', 32).notNullable().defaultTo('S3_SYNC');
    });

    await addColumnIfMissing(knex, 'file_assets', 'storage_sync_status', (table) => {
      table.string('storage_sync_status', 32).notNullable().defaultTo('SYNCED');
    });
    await addColumnIfMissing(knex, 'file_assets', 'pending_relative_path', (table) => {
      table.string('pending_relative_path', 1024).nullable();
    });
    await addColumnIfMissing(knex, 'file_assets', 'storage_object_version', (table) => {
      table.string('storage_object_version', 255).nullable();
    });
    await addColumnIfMissing(knex, 'file_assets', 'storage_sync_error_code', (table) => {
      table.string('storage_sync_error_code', 128).nullable();
    });
    await addColumnIfMissing(knex, 'file_assets', 'storage_sync_updated_at', (table) => {
      table.timestamp('storage_sync_updated_at', { useTz: true }).nullable();
    });

    if (!await hasTable(knex, 'storage_sync_jobs')) {
      await knex.schema.createTable('storage_sync_jobs', (table) => {
        table.bigIncrements('id').primary();
        table.integer('tenant_id').unsigned().notNullable();
        table.bigInteger('file_asset_id').unsigned().notNullable();
        table.integer('storage_config_id').unsigned().nullable();
        table.string('storage_config_mode', 32).nullable();
        table.string('object_key', 1024).notNullable();
        table.string('pending_relative_path', 1024).notNullable();
        table.string('checksum', 128).nullable();
        table.bigInteger('file_size').notNullable().defaultTo(0);
        table.string('operation', 32).notNullable().defaultTo('UPLOAD');
        table.string('status', 32).notNullable().defaultTo('PENDING');
        table.integer('priority').notNullable().defaultTo(100);
        table.integer('attempt_count').notNullable().defaultTo(0);
        table.timestamp('next_retry_at', { useTz: true }).nullable();
        table.string('last_error_classification', 64).nullable();
        table.text('last_error_message').nullable();
        table.string('lease_owner', 255).nullable();
        table.timestamp('lease_expires_at', { useTz: true }).nullable();
        table.timestamp('heartbeat_at', { useTz: true }).nullable();
        table.timestamp('completed_at', { useTz: true }).nullable();
        table.timestamp('cancelled_at', { useTz: true }).nullable();
        table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
        table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
      });
    }

    if (await hasTable(knex, 'tenant_storages')) {
      await knex('tenant_storages')
        .where({ provider: 'local' })
        .andWhere((builder) => builder.whereNull('storage_mode').orWhere('storage_mode', 'S3_SYNC'))
        .update({ storage_mode: 'LOCAL' });
      await knex('tenant_storages')
        .where({ provider: 's3' })
        .andWhere((builder) => builder.whereNull('storage_mode'))
        .update({ storage_mode: 'S3_SYNC' });
    }

    if (await hasTable(knex, 'file_assets')) {
      await knex('file_assets')
        .whereNull('storage_sync_status')
        .update({ storage_sync_status: 'SYNCED' });
    }

    if (isPostgres(knex)) {
      await knex.raw('create index if not exists storage_sync_jobs_status_retry_idx on storage_sync_jobs (status, next_retry_at, priority, id)');
      await knex.raw('create index if not exists storage_sync_jobs_file_asset_idx on storage_sync_jobs (file_asset_id, status)');
      await knex.raw('create index if not exists storage_sync_jobs_tenant_idx on storage_sync_jobs (tenant_id, status)');
      await knex.raw('create index if not exists storage_sync_jobs_lease_idx on storage_sync_jobs (lease_expires_at, status)');
      await knex.raw('create unique index if not exists storage_sync_jobs_open_file_asset_uq on storage_sync_jobs (file_asset_id) where status in (\'PENDING\', \'SYNCING\', \'RETRY_WAIT\')');
    }
  },

  async down(knex) {
    if (isPostgres(knex)) {
      await knex.raw('drop index if exists storage_sync_jobs_status_retry_idx');
      await knex.raw('drop index if exists storage_sync_jobs_file_asset_idx');
      await knex.raw('drop index if exists storage_sync_jobs_tenant_idx');
      await knex.raw('drop index if exists storage_sync_jobs_lease_idx');
      await knex.raw('drop index if exists storage_sync_jobs_open_file_asset_uq');
    }

    if (await hasTable(knex, 'storage_sync_jobs')) {
      await knex.schema.dropTable('storage_sync_jobs');
    }

    if (await hasTable(knex, 'file_assets')) {
      if (await hasColumn(knex, 'file_assets', 'storage_sync_updated_at')) {
        await knex.schema.alterTable('file_assets', (table) => table.dropColumn('storage_sync_updated_at'));
      }
      if (await hasColumn(knex, 'file_assets', 'storage_sync_error_code')) {
        await knex.schema.alterTable('file_assets', (table) => table.dropColumn('storage_sync_error_code'));
      }
      if (await hasColumn(knex, 'file_assets', 'storage_object_version')) {
        await knex.schema.alterTable('file_assets', (table) => table.dropColumn('storage_object_version'));
      }
      if (await hasColumn(knex, 'file_assets', 'pending_relative_path')) {
        await knex.schema.alterTable('file_assets', (table) => table.dropColumn('pending_relative_path'));
      }
      if (await hasColumn(knex, 'file_assets', 'storage_sync_status')) {
        await knex.schema.alterTable('file_assets', (table) => table.dropColumn('storage_sync_status'));
      }
    }

    if (await hasTable(knex, 'tenant_storages') && await hasColumn(knex, 'tenant_storages', 'storage_mode')) {
      await knex.schema.alterTable('tenant_storages', (table) => table.dropColumn('storage_mode'));
    }
  },
};

