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

async function createIndexIfColumnsExist(knex: any, tableName: string, indexName: string, columns: string[], unique = false) {
  if (!(await hasTable(knex, tableName))) return;
  if (!(await Promise.all(columns.map((column) => hasColumn(knex, tableName, column)))).every(Boolean)) return;
  const prefix = unique ? 'create unique index if not exists' : 'create index if not exists';
  const quotedColumns = columns.map((column) => `"${column}"`).join(', ');
  await knex.raw(`${prefix} ${indexName} on ${tableName} (${quotedColumns})`);
}

async function backfillTenantSnapshotIfPossible(knex: any) {
  if (!(await hasTable(knex, 'payments')) || !(await hasTable(knex, 'payments_tenant_lnk'))) return;
  if (!(await Promise.all([
    hasColumn(knex, 'payments', 'tenant_id_snapshot'),
    hasColumn(knex, 'payments', 'id'),
    hasColumn(knex, 'payments_tenant_lnk', 'payment_id'),
    hasColumn(knex, 'payments_tenant_lnk', 'tenant_id'),
  ])).every(Boolean)) return;

  await knex.raw(`
    update payments p
    set tenant_id_snapshot = l.tenant_id
    from payments_tenant_lnk l
    where l.payment_id = p.id
      and p.tenant_id_snapshot is null
  `);
}

async function backfillExternalRefNormalizedIfPossible(knex: any) {
  if (!(await hasTable(knex, 'payments'))) return;
  if (!(await Promise.all([
    hasColumn(knex, 'payments', 'external_ref_normalized'),
    hasColumn(knex, 'payments', 'external_ref'),
  ])).every(Boolean)) return;

  await knex.raw(`
    update payments
    set external_ref_normalized = upper(regexp_replace(btrim(coalesce(external_ref, '')), '\\s+', ' ', 'g'))
    where external_ref_normalized is null
      and btrim(coalesce(external_ref, '')) <> ''
  `);
}

async function ensurePaymentIntegrityIndexes(knex: any) {
  await createIndexIfColumnsExist(knex, 'payments', 'payments_external_ref_normalized_idx', ['external_ref_normalized']);
  await createIndexIfColumnsExist(knex, 'payments', 'payments_idempotency_key_idx', ['idempotency_key']);

  const canCreateBankRefUnique = (await Promise.all([
    hasColumn(knex, 'payments', 'tenant_id_snapshot'),
    hasColumn(knex, 'payments', 'received_bank_code_normalized'),
    hasColumn(knex, 'payments', 'received_account_number_normalized'),
    hasColumn(knex, 'payments', 'external_ref_normalized'),
    hasColumn(knex, 'payments', 'processing_status'),
  ])).every(Boolean);

  if (canCreateBankRefUnique) {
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
  }

  const canCreateIdempotencyUnique = (await Promise.all([
    hasColumn(knex, 'payments', 'tenant_id_snapshot'),
    hasColumn(knex, 'payments', 'idempotency_key'),
  ])).every(Boolean);

  if (canCreateIdempotencyUnique) {
    await knex.raw(`
      create unique index if not exists payments_tenant_idempotency_unique
      on payments (tenant_id_snapshot, idempotency_key)
      where tenant_id_snapshot is not null
        and idempotency_key is not null
        and idempotency_key <> ''
    `);
  }
}

async function ensureBankReconciliationIndexes(knex: any) {
  await createIndexIfColumnsExist(knex, 'bank_statement_transactions', 'bank_statement_transactions_key_unique', ['transaction_key'], true);
  await createIndexIfColumnsExist(knex, 'bank_statement_transactions', 'bank_statement_transactions_external_ref_idx', ['external_ref_normalized']);
  await createIndexIfColumnsExist(knex, 'bank_statement_batches', 'bank_statement_batches_code_unique', ['code'], true);
}

export async function ensureFeePaymentIntegrityIndexes(strapi: any) {
  const knex = strapi.db.connection;
  const client = String(knex?.client?.config?.client || '').toLowerCase();
  if (!client.includes('pg')) return;

  await backfillTenantSnapshotIfPossible(knex);
  await backfillExternalRefNormalizedIfPossible(knex);
  await ensurePaymentIntegrityIndexes(knex);
  await ensureBankReconciliationIndexes(knex);

  strapi.log?.info?.('[fee-payment-integrity] ensured payment/bank indexes and backfills');
}

