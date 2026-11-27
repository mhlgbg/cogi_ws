async function hasTable(knex, tableName) {
  try {
    return await knex.schema.hasTable(tableName)
  } catch {
    return false
  }
}

async function hasColumn(knex, tableName, columnName) {
  try {
    return await knex.schema.hasColumn(tableName, columnName)
  } catch {
    return false
  }
}

async function ensureShadowColumn(knex, tableName, columnName) {
  if (!(await hasTable(knex, tableName))) return
  if (await hasColumn(knex, tableName, columnName)) return
  await knex.schema.alterTable(tableName, (table) => {
    table.integer(columnName).unsigned().nullable()
  })
}

async function backfillShadowColumns(knex) {
  const tableName = 'learning_object_structured_node_links'
  if (!(await hasTable(knex, tableName))) return
  await ensureShadowColumn(knex, tableName, 'tenant_id')
  await ensureShadowColumn(knex, tableName, 'learning_object_id')
  await ensureShadowColumn(knex, tableName, 'structured_node_id')

  const mappings = [
    {
      linkTable: 'learning_object_structured_node_links_tenant_lnk',
      sourceColumn: 'learning_object_structured_node_link_id',
      targetColumn: 'tenant_id',
      shadowColumn: 'tenant_id',
    },
    {
      linkTable: 'learning_object_structured_nodd4178_learning_object_lnk',
      sourceColumn: 'learning_object_structured_node_link_id',
      targetColumn: 'learning_object_id',
      shadowColumn: 'learning_object_id',
    },
    {
      linkTable: 'learning_object_structured_nodd4178_structured_node_lnk',
      sourceColumn: 'learning_object_structured_node_link_id',
      targetColumn: 'structured_node_id',
      shadowColumn: 'structured_node_id',
    },
  ]

  for (const mapping of mappings) {
    if (!(await hasTable(knex, mapping.linkTable))) continue
    const client = String(knex?.client?.config?.client || '').toLowerCase()
    if (!client.includes('pg')) continue
    await knex.raw(`
      update ${tableName} as base
      set ${mapping.shadowColumn} = link.${mapping.targetColumn}
      from ${mapping.linkTable} as link
      where base.id = link.${mapping.sourceColumn}
        and base.${mapping.shadowColumn} is distinct from link.${mapping.targetColumn}
        and link.${mapping.targetColumn} is not null
    `)
  }
}

async function removeDuplicateRows(knex) {
  const tableName = 'learning_object_structured_node_links'
  if (!(await hasTable(knex, tableName))) return
  const required = ['tenant_id', 'learning_object_id', 'structured_node_id', 'purpose', 'id']
  for (const column of required) {
    if (!(await hasColumn(knex, tableName, column))) return
  }

  const duplicates = await knex(tableName)
    .select(['tenant_id', 'learning_object_id', 'structured_node_id', 'purpose'])
    .select(knex.raw('MIN(id) as keep_id'))
    .groupBy(['tenant_id', 'learning_object_id', 'structured_node_id', 'purpose'])
    .havingRaw('COUNT(*) > 1')

  for (const row of duplicates || []) {
    const keepId = Number(row.keep_id)
    if (!Number.isInteger(keepId) || keepId <= 0) continue
    await knex(tableName)
      .where({
        tenant_id: row.tenant_id,
        learning_object_id: row.learning_object_id,
        structured_node_id: row.structured_node_id,
        purpose: row.purpose,
      })
      .whereNot('id', keepId)
      .del()
  }
}

async function createIndexes(knex) {
  const tableName = 'learning_object_structured_node_links'
  if (!(await hasTable(knex, tableName))) return

  const uniqueColumns = ['tenant_id', 'learning_object_id', 'structured_node_id', 'purpose']
  const reverseColumns = ['tenant_id', 'structured_node_id', 'status']
  const forwardColumns = ['tenant_id', 'learning_object_id', 'status']
  const allColumns = [...new Set([...uniqueColumns, ...reverseColumns, ...forwardColumns])]

  for (const column of allColumns) {
    if (!(await hasColumn(knex, tableName, column))) return
  }

  const client = String(knex?.client?.config?.client || '').toLowerCase()
  if (client.includes('pg')) {
    await knex.raw('create unique index if not exists learning_object_node_purpose_unique on learning_object_structured_node_links ("tenant_id", "learning_object_id", "structured_node_id", "purpose")')
    await knex.raw('create index if not exists learning_object_node_reverse_idx on learning_object_structured_node_links ("tenant_id", "structured_node_id", "status")')
    await knex.raw('create index if not exists learning_object_node_forward_idx on learning_object_structured_node_links ("tenant_id", "learning_object_id", "status")')
    return
  }

  try {
    await knex.schema.alterTable(tableName, (table) => {
      table.unique(uniqueColumns, 'learning_object_node_purpose_unique')
      table.index(reverseColumns, 'learning_object_node_reverse_idx')
      table.index(forwardColumns, 'learning_object_node_forward_idx')
    })
  } catch {
    // Ignore duplicate index creation.
  }
}

module.exports = {
  async up(knex) {
    await backfillShadowColumns(knex)
    await removeDuplicateRows(knex)
    await createIndexes(knex)
  },

  async down() {
  },
}
