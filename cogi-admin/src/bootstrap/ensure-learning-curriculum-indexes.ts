async function hasTable(knex: any, tableName: string) {
  try {
    return await knex.schema.hasTable(tableName)
  } catch {
    return false
  }
}

async function hasColumn(knex: any, tableName: string, columnName: string) {
  try {
    return await knex.schema.hasColumn(tableName, columnName)
  } catch {
    return false
  }
}

async function ensureShadowColumns(knex: any, tableName: string) {
  if (!(await hasTable(knex, tableName))) return
  for (const columnName of ['tenant_id', 'learning_object_id', 'structured_node_id']) {
    if (await hasColumn(knex, tableName, columnName)) continue
    await knex.schema.alterTable(tableName, (table: any) => {
      table.integer(columnName).unsigned().nullable()
    })
  }
}

async function backfillShadowColumns(knex: any, tableName: string) {
  if (!(await hasTable(knex, tableName))) return
  const client = String(knex?.client?.config?.client || '').toLowerCase()
  if (!client.includes('pg')) return
  const mappings = [
    ['learning_object_structured_node_links_tenant_lnk', 'tenant_id', 'tenant_id'],
    ['learning_object_structured_nodd4178_learning_object_lnk', 'learning_object_id', 'learning_object_id'],
    ['learning_object_structured_nodd4178_structured_node_lnk', 'structured_node_id', 'structured_node_id'],
  ]
  for (const [linkTable, targetColumn, shadowColumn] of mappings) {
    if (!(await hasTable(knex, linkTable))) continue
    await knex.raw(`
      update ${tableName} as base
      set ${shadowColumn} = link.${targetColumn}
      from ${linkTable} as link
      where base.id = link.learning_object_structured_node_link_id
        and base.${shadowColumn} is distinct from link.${targetColumn}
        and link.${targetColumn} is not null
    `)
  }
}

async function ensureIndex(knex: any, tableName: string, indexName: string, columns: string[], unique: boolean) {
  if (!(await hasTable(knex, tableName))) return
  const allPresent = await Promise.all(columns.map((column) => hasColumn(knex, tableName, column)))
  if (!allPresent.every(Boolean)) return

  const client = String(knex?.client?.config?.client || '').toLowerCase()
  if (client.includes('pg')) {
    const prefix = unique ? 'create unique index if not exists' : 'create index if not exists'
    await knex.raw(`${prefix} ${indexName} on ${tableName} (${columns.map((column) => `"${column}"`).join(', ')})`)
    return
  }

  try {
    await knex.schema.alterTable(tableName, (table: any) => {
      if (unique) table.unique(columns, indexName)
      else table.index(columns, indexName)
    })
  } catch {
    // Ignore duplicate index attempts.
  }
}

export async function ensureLearningCurriculumDatabaseIndexes(strapi: any) {
  const knex = strapi.db.connection
  const tableName = 'learning_object_structured_node_links'

  await ensureShadowColumns(knex, tableName)
  await backfillShadowColumns(knex, tableName)

  await ensureIndex(knex, tableName, 'learning_object_node_purpose_unique',
    ['tenant_id', 'learning_object_id', 'structured_node_id', 'purpose'], true)
  await ensureIndex(knex, tableName, 'learning_object_node_reverse_idx',
    ['tenant_id', 'structured_node_id', 'status'], false)
  await ensureIndex(knex, tableName, 'learning_object_node_forward_idx',
    ['tenant_id', 'learning_object_id', 'status'], false)

  strapi.log?.info?.('[learning-curriculum] ensured mapping indexes')
}
