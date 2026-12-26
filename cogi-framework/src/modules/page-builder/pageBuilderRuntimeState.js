export function normalizePositiveInteger(value, fallback) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function buildModuleInitialState(definition) {
  const source = definition && typeof definition === 'object' ? definition : {}
  const schemaConfigDefaults = Object.fromEntries(
    Object.entries(source.configSchema || {})
      .filter(([, schema]) => schema && typeof schema === 'object' && Object.prototype.hasOwnProperty.call(schema, 'default'))
      .map(([key, schema]) => [key, schema.default]),
  )
  const configDefaults = {
    ...schemaConfigDefaults,
    ...(source.defaultConfig && typeof source.defaultConfig === 'object' ? source.defaultConfig : {}),
  }
  const explicitParamDefaults = source.defaultParams && typeof source.defaultParams === 'object'
    ? source.defaultParams
    : {}
  const schemaDefaults = Object.fromEntries(
    Object.entries(source.parameterSchema || {})
      .filter(([, schema]) => schema && typeof schema === 'object' && Object.prototype.hasOwnProperty.call(schema, 'default'))
      .map(([key, schema]) => [key, schema.default]),
  )
  const defaultBindings = Object.fromEntries(
    Object.entries(source.parameterSchema || {})
      .filter(([, schema]) => {
        const allowedSources = Array.isArray(schema?.allowedSources) ? schema.allowedSources : []
        return allowedSources.length === 1 && allowedSources[0] === 'instanceQuery'
      })
      .map(([key]) => [key, { source: 'instanceQuery', key }]),
  )
  return {
    moduleConfig: { ...configDefaults },
    params: { ...schemaDefaults, ...explicitParamDefaults },
    bindings: defaultBindings,
  }
}

export function normalizeModuleInstanceState(definition, instance) {
  const source = instance && typeof instance === 'object' ? instance : {}
  const registry = definition && typeof definition === 'object' ? definition : {}
  const initial = buildModuleInitialState(registry)
  const configKeys = new Set(Object.keys(registry.configSchema || {}))
  const parameterKeys = new Set(Object.keys(registry.parameterSchema || {}))
  const storedParams = source.params && typeof source.params === 'object' ? source.params : {}
  const storedConfig = source.moduleConfig && typeof source.moduleConfig === 'object' ? source.moduleConfig : {}
  const moduleConfig = { ...initial.moduleConfig, ...storedConfig }

  for (const key of configKeys) {
    if (!Object.prototype.hasOwnProperty.call(storedConfig, key) && Object.prototype.hasOwnProperty.call(storedParams, key)) {
      moduleConfig[key] = storedParams[key]
    }
  }

  const params = { ...initial.params }
  for (const [key, value] of Object.entries(storedParams)) {
    if (parameterKeys.has(key)) params[key] = value
  }

  return {
    moduleConfig,
    params,
    bindings: {
      ...initial.bindings,
      ...(source.bindings && typeof source.bindings === 'object' ? source.bindings : {}),
    },
  }
}

export function mergeInstanceSearchParams(currentSearchParams, instanceId, changes) {
  const next = new URLSearchParams(currentSearchParams)
  const normalizedChanges = changes || {}
  for (const [key, value] of Object.entries(normalizedChanges)) {
    const namespaceKey = `${instanceId}_${key}`
    if (value === undefined || value === null || String(value).trim() === '') {
      next.delete(namespaceKey)
      continue
    }
    if (key === 'page' && Number(value) === 1) {
      next.delete(namespaceKey)
      continue
    }
    if (key === 'q' && String(value).trim() === '') {
      next.delete(namespaceKey)
      continue
    }
    next.set(namespaceKey, String(value))
  }
  if (Object.prototype.hasOwnProperty.call(normalizedChanges, 'q')) {
    if (!Object.prototype.hasOwnProperty.call(normalizedChanges, 'page')) {
      next.delete(`${instanceId}_page`)
    } else if (Number(normalizedChanges.page) === 1) {
      next.delete(`${instanceId}_page`)
    }
  }
  return next
}

export function resolveInstanceParams(defaults, instanceParams, bindings, instanceId, routeParams, searchParams) {
  let resolved = {
    ...(defaults || {}),
    ...(instanceParams || {}),
  }
  for (const [paramName, binding] of Object.entries(bindings || {})) {
    if (!binding || typeof binding !== 'object') continue
    if (binding.source === 'fixed') {
      resolved[paramName] = binding.value
      continue
    }
    if (binding.source === 'route') {
      const routeValue = routeParams?.[binding.key]
      if (routeValue !== undefined && routeValue !== null && String(routeValue).trim() !== '') {
        resolved[paramName] = String(routeValue)
      }
      continue
    }
    if (binding.source === 'query' || binding.source === 'instanceQuery') {
      const namespaceKey = `${instanceId}_${binding.key || paramName}`
      if (!searchParams.has(namespaceKey)) continue
      const rawValue = searchParams.get(namespaceKey)
      if (paramName === 'page' || paramName === 'pageSize') {
        const fallback = normalizePositiveInteger(resolved[paramName], paramName === 'page' ? 1 : 10)
        resolved[paramName] = normalizePositiveInteger(rawValue, fallback)
      } else {
        resolved[paramName] = rawValue === null ? '' : String(rawValue)
      }
      continue
    }
    if (binding.source === 'pageQuery') {
      const key = String(binding.key || paramName).trim()
      if (!key || !searchParams.has(key)) continue
      const rawValue = searchParams.get(key)
      if (paramName === 'page' || paramName === 'pageSize') {
        const fallback = normalizePositiveInteger(resolved[paramName], paramName === 'page' ? 1 : 10)
        resolved[paramName] = normalizePositiveInteger(rawValue, fallback)
      } else {
        resolved[paramName] = rawValue === null ? '' : String(rawValue)
      }
    }
  }
  return resolved
}

export function normalizePageLayoutForEditor(layout) {
  const MAX_NESTED_ROW_DEPTH = 5
  const source = layout && typeof layout === 'object' ? layout : {}
  const rows = Array.isArray(source.rows) ? source.rows : []
  const clampSpan = (value, fallback) => {
    const parsed = Number(value)
    if (!Number.isInteger(parsed)) return fallback
    return Math.max(1, Math.min(12, parsed))
  }
  const normalizeCell = (cell, depth, rowIndex, cellIndex) => {
    const normalizedCell = {
      id: String(cell?.id || `cell-${depth}-${rowIndex + 1}-${cellIndex + 1}`),
      style: cell?.style && typeof cell.style === 'object' ? cell.style : {},
      responsive: cell?.responsive && typeof cell.responsive === 'object'
        ? {
          ...cell.responsive,
          desktopSpan: clampSpan(cell.responsive.desktopSpan, 12),
          tabletSpan: clampSpan(cell.responsive.tabletSpan, clampSpan(cell.responsive.desktopSpan, 12)),
          mobileSpan: clampSpan(cell.responsive.mobileSpan, 12),
        }
        : { desktopSpan: 12, tabletSpan: 12, mobileSpan: 12 },
      moduleConfig: cell?.moduleConfig && typeof cell.moduleConfig === 'object' ? cell.moduleConfig : {},
      actions: Array.isArray(cell?.actions) ? cell.actions : [],
      moduleType: String(cell?.moduleType || ''),
      instanceId: String(cell?.instanceId || cell?.id || ''),
      params: cell?.params && typeof cell.params === 'object' ? cell.params : {},
      bindings: cell?.bindings && typeof cell.bindings === 'object' ? cell.bindings : {},
      slot: String(cell?.slot || ''),
      cellType: String(cell?.cellType || '').toLowerCase(),
      rows: [],
    }

    const nestedRows = Array.isArray(cell?.rows) ? cell.rows : []
    const hasNested = nestedRows.length > 0
    const legacyType = normalizedCell.moduleType ? 'module' : 'layout'
    normalizedCell.cellType = ['module', 'layout'].includes(normalizedCell.cellType) ? normalizedCell.cellType : legacyType

    if (normalizedCell.cellType === 'layout' && depth < MAX_NESTED_ROW_DEPTH && hasNested) {
      normalizedCell.rows = normalizeRows(nestedRows, depth + 1)
    } else {
      normalizedCell.rows = []
    }
    return normalizedCell
  }

  const normalizeRows = (inputRows, depth) => (Array.isArray(inputRows) ? inputRows : [])
    .map((row, rowIndex) => {
      const normalizedRow = {
        id: String(row?.id || `row-${depth}-${rowIndex + 1}`),
        style: row?.style && typeof row.style === 'object' ? row.style : {},
        responsive: row?.responsive && typeof row.responsive === 'object'
          ? {
            ...row.responsive,
            widthMode: row.responsive.widthMode || 'full',
            contentWidthMode: row.responsive.contentWidthMode || 'inherit-page',
            contentAlign: row.responsive.contentAlign || 'inherit-page',
            gutterMode: row.responsive.gutterMode || 'inherit-page',
            cellGap: row.responsive.cellGap || '0px',
            verticalAlign: row.responsive.verticalAlign || 'top',
          }
          : {
            widthMode: 'full',
            contentWidthMode: 'inherit-page',
            contentAlign: 'inherit-page',
            gutterMode: 'inherit-page',
            cellGap: '0px',
            verticalAlign: 'top',
          },
      }

      const directCells = Array.isArray(row?.cells) ? row.cells : []
      const columns = Array.isArray(row?.columns) ? row.columns : []
      const normalizedColumns = columns.map((column) => ({
        id: String(column?.id || ''),
        style: column?.style && typeof column.style === 'object' ? column.style : {},
        responsive: column?.responsive && typeof column.responsive === 'object' ? column.responsive : {},
        cells: Array.isArray(column?.cells)
          ? column.cells.map((cell, cellIndex) => normalizeCell(cell, depth, rowIndex, cellIndex))
          : [],
      }))
      normalizedRow.cells = [
        ...directCells.map((cell, cellIndex) => normalizeCell(cell, depth, rowIndex, cellIndex)),
        ...normalizedColumns.flatMap((column) => column.cells),
      ]
      normalizedRow.columns = normalizedColumns
      return normalizedRow
    })
    .filter((row) => row.id)

  return {
    pageStyle: source.pageStyle && typeof source.pageStyle === 'object' ? source.pageStyle : {},
    style: source.style && typeof source.style === 'object' ? source.style : {},
    responsive: source.responsive && typeof source.responsive === 'object' ? source.responsive : {},
    rows: normalizeRows(rows, 0),
  }
}

export function normalizeBuilderListPayload(payload) {
  if (Array.isArray(payload)) return payload
  if (payload && Array.isArray(payload.data)) return payload.data
  return []
}
