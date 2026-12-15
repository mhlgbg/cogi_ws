'use strict';

async function hasTable(knex, tableName) {
  try {
    return await knex.schema.hasTable(tableName);
  } catch {
    return false;
  }
}

async function hasColumn(knex, tableName, columnName) {
  try {
    return await knex.schema.hasColumn(tableName, columnName);
  } catch {
    return false;
  }
}

async function addStringColumn(knex, tableName, columnName, length) {
  if (await hasColumn(knex, tableName, columnName)) return;
  await knex.schema.alterTable(tableName, (table) => table.string(columnName, length).nullable());
}

async function addIntegerColumn(knex, tableName, columnName) {
  if (await hasColumn(knex, tableName, columnName)) return;
  await knex.schema.alterTable(tableName, (table) => table.integer(columnName).unsigned().nullable());
}

async function addJsonColumn(knex, tableName, columnName) {
  if (await hasColumn(knex, tableName, columnName)) return;
  await knex.schema.alterTable(tableName, (table) => table.json(columnName).nullable());
}

async function createIndexIfExists(knex, tableName, indexName, columns, unique = false) {
  const existing = await Promise.all(columns.map((column) => hasColumn(knex, tableName, column)));
  if (existing.some((value) => !value)) return;
  const client = String(knex?.client?.config?.client || '').toLowerCase();
  if (client.includes('pg')) {
    const quoted = columns.map((column) => `"${column}"`).join(', ');
    await knex.raw(`${unique ? 'create unique index if not exists' : 'create index if not exists'} ${indexName} on ${tableName} (${quoted})`);
  }
}

async function createPartialUniqueIndex(knex) {
  const client = String(knex?.client?.config?.client || '').toLowerCase();
  if (!client.includes('pg')) return;
  await knex.raw(`
    create unique index if not exists payments_tenant_bank_ref_unique
    on payments (
      tenant_id_snapshot,
      received_bank_code_normalized,
      received_account_number_normalized,
      external_ref_normalized
    )
    where external_ref_normalized is not null
      and external_ref_normalized <> ''
      and tenant_id_snapshot is not null
      and processing_status <> 'cancelled'
  `);
  await knex.raw(`
    create unique index if not exists payments_tenant_idempotency_unique
    on payments (tenant_id_snapshot, idempotency_key)
    where tenant_id_snapshot is not null
      and idempotency_key is not null
      and idempotency_key <> ''
  `);
}

async function backfillTenantSnapshot(knex) {
  const client = String(knex?.client?.config?.client || '').toLowerCase();
  if (!client.includes('pg')) return;
  await knex.raw(`
    update payments p
    set tenant_id_snapshot = l.tenant_id
    from payments_tenant_lnk l
    where l.payment_id = p.id
      and p.tenant_id_snapshot is null
  `);
}

async function backfillExternalRefNormalized(knex) {
  const client = String(knex?.client?.config?.client || '').toLowerCase();
  if (!client.includes('pg')) return;
  await knex.raw(`
    update payments
    set external_ref_normalized = upper(regexp_replace(btrim(coalesce(external_ref, '')), '\\s+', ' ', 'g'))
    where external_ref_normalized is null
      and btrim(coalesce(external_ref, '')) <> ''
  `);
}

module.exports = {
  async up(knex) {
    if (!(await hasTable(knex, 'payments'))) return;
    await addStringColumn(knex, 'payments', 'external_ref_normalized', 255);
    await addStringColumn(knex, 'payments', 'received_bank_code_snapshot', 20);
    await addStringColumn(knex, 'payments', 'received_bank_name_snapshot', 150);
    await addStringColumn(knex, 'payments', 'received_account_number_snapshot', 100);
    await addStringColumn(knex, 'payments', 'received_account_holder_snapshot', 150);
    await addStringColumn(knex, 'payments', 'received_bank_code_normalized', 20);
    await addStringColumn(knex, 'payments', 'received_account_number_normalized', 100);
    await addStringColumn(knex, 'payments', 'idempotency_key', 100);
    await addStringColumn(knex, 'payments', 'idempotency_fingerprint', 64);
    await addIntegerColumn(knex, 'payments', 'tenant_id_snapshot');
    await addJsonColumn(knex, 'payments', 'edit_history');
    await addJsonColumn(knex, 'payments', 'external_ref_aliases');

    await backfillTenantSnapshot(knex);
    await backfillExternalRefNormalized(knex);
    await createIndexIfExists(knex, 'payments', 'payments_external_ref_normalized_idx', ['external_ref_normalized']);
    await createIndexIfExists(knex, 'payments', 'payments_idempotency_key_idx', ['idempotency_key']);
    await createPartialUniqueIndex(knex);
  },

  async down(knex) {
    if (!(await hasTable(knex, 'payments'))) return;
    const client = String(knex?.client?.config?.client || '').toLowerCase();
    if (client.includes('pg')) {
      await knex.raw('drop index if exists payments_tenant_bank_ref_unique');
      await knex.raw('drop index if exists payments_tenant_idempotency_unique');
    }
  },
};
