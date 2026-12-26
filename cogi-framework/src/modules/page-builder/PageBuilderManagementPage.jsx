import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CFormCheck,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CRow,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import {
  copyBuilderPage,
  createBuilderPage,
  deleteBuilderPage,
  draftBuilderPage,
  getApiMessage,
  getBuilderPage,
  getBuilderPages,
  getBuilderTemplates,
  publishBuilderPage,
  updateBuilderPage,
} from './pageBuilderService'
import { PAGE_BUILDER_MODULE_REGISTRY } from './moduleRegistry'
import PageBuilderMenuModuleRenderer, { normalizeMenuItems } from './PageBuilderMenuModule'
import PageBuilderImageModuleRenderer from './PageBuilderImageModule'
import PageBuilderImageSliderModuleRenderer from './PageBuilderImageSliderModule'
import PageBuilderRuntimePage from './PageBuilderRuntime'
import { getLegacyMediaUrl, normalizeMediaReferenceInput, resolveMediaReferenceUrl } from './pageBuilderMediaReference'
import {
  resolveCustomHtmlSharedCode,
  resolveCustomHtmlSharedContent,
  resolveCustomHtmlSource,
} from './customHtmlResolver'
import {
  buildModuleInitialState,
  normalizeBuilderListPayload,
  normalizeModuleInstanceState,
} from './pageBuilderRuntimeState'
import { createSharedContent, getSharedContents } from './sharedContentService'
import FileAssetPickerModal from '../learning-management/components/FileAssetPickerModal'
import { getCategories } from '../content-management/services/categoryService'

const moduleRegistry = Object.fromEntries(
  PAGE_BUILDER_MODULE_REGISTRY.map((moduleDefinition) => ([
    moduleDefinition.code,
    {
      ...moduleDefinition,
      defaults: moduleDefinition.defaultConfig && typeof moduleDefinition.defaultConfig === 'object'
        ? moduleDefinition.defaultConfig
        : {},
      defaultParams: moduleDefinition.defaultParams && typeof moduleDefinition.defaultParams === 'object'
        ? moduleDefinition.defaultParams
        : {},
    },
  ])),
)

function createId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function createEmptyLayout() {
  return {
    pageStyle: createDefaultPageStyle(),
    style: {},
    responsive: { desktopColumns: 1, tabletColumns: 1, mobileColumns: 1 },
    rows: [
      {
        id: createId('row'),
        style: {},
        responsive: createDefaultRowResponsive(),
        cells: [
          {
            id: createId('cell'),
            cellType: 'module',
            instanceId: createId('m'),
            moduleType: 'custom-html',
            params: { html: '' },
            moduleConfig: {},
            actions: [],
            bindings: {},
            rows: [],
            style: {},
            responsive: createDefaultCellResponsive(),
          },
        ],
      },
    ],
  }
}

function createDefaultPage() {
  return {
    title: '',
    slug: '',
    summary: '',
    status: 'draft',
    isHome: false,
    isTemplate: false,
    templateName: '',
    seoTitle: '',
    seoDescription: '',
    layout: createEmptyLayout(),
  }
}

function cloneLayout(layout) {
  const source = layout && typeof layout === 'object' ? layout : createEmptyLayout()
  return JSON.parse(JSON.stringify(source))
}

function normalizeLayoutDefaults(layout) {
  const next = cloneLayout(layout)
  next.pageStyle = {
    ...createDefaultPageStyle(),
    ...(next.pageStyle && typeof next.pageStyle === 'object' ? next.pageStyle : {}),
  }
  const normalizeRows = (rows) => (Array.isArray(rows) ? rows : []).map((row) => ({
    ...row,
    style: row?.style && typeof row.style === 'object' ? row.style : {},
    responsive: {
      ...createDefaultRowResponsive(),
      ...(row?.responsive && typeof row.responsive === 'object' ? row.responsive : {}),
    },
    cells: Array.isArray(row?.cells)
      ? row.cells.map((cell) => {
        const nestedRows = Array.isArray(cell?.rows) ? normalizeRows(cell.rows) : []
        const resolvedCellType = String(cell?.cellType || '').toLowerCase() || (nestedRows.length > 0 ? 'layout' : 'module')
        const definition = moduleRegistry[String(cell?.moduleType || '')]
        const normalizedModuleState = definition
          ? normalizeModuleInstanceState(definition, cell)
          : {
              moduleConfig: cell?.moduleConfig && typeof cell.moduleConfig === 'object' ? cell.moduleConfig : {},
              params: cell?.params && typeof cell.params === 'object' ? cell.params : {},
              bindings: cell?.bindings && typeof cell.bindings === 'object' ? cell.bindings : {},
            }
        return {
          ...cell,
          cellType: ['module', 'layout'].includes(resolvedCellType) ? resolvedCellType : 'module',
          style: cell?.style && typeof cell.style === 'object' ? cell.style : {},
          responsive: {
            ...createDefaultCellResponsive(),
            ...(cell?.responsive && typeof cell.responsive === 'object' ? cell.responsive : {}),
          },
          moduleConfig: normalizedModuleState.moduleConfig,
          params: normalizedModuleState.params,
          bindings: normalizedModuleState.bindings,
          actions: Array.isArray(cell?.actions) ? cell.actions : [],
          rows: nestedRows,
        }
      })
      : [],
  }))
  next.rows = normalizeRows(next.rows)
  return next
}

function moveArrayItem(items, index, direction) {
  const target = index + direction
  if (target < 0 || target >= items.length) return items
  const next = [...items]
  const [item] = next.splice(index, 1)
  next.splice(target, 0, item)
  return next
}

const PAGE_WIDTH_PRESETS = ['full', '960px', '1140px', '1200px', '1280px', '1440px', 'custom']

function createDefaultPageStyle() {
  return {
    backgroundColor: '#f4f6f9',
    defaultContentWidthMode: 'custom',
    defaultContentMaxWidth: '1280px',
    defaultContentAlign: 'center',
    defaultRowGap: '0px',
    defaultHorizontalGutter: '16px',
    mobileHorizontalGutter: '12px',
  }
}

function createDefaultRowResponsive() {
  return {
    widthMode: 'full',
    contentWidthMode: 'inherit-page',
    contentMaxWidth: '',
    contentAlign: 'inherit-page',
    gutterMode: 'inherit-page',
    horizontalGutter: '',
    mobileHorizontalGutter: '',
    cellGap: '0px',
    verticalAlign: 'top',
  }
}

function createDefaultCellResponsive() {
  return {
    desktopSpan: 12,
    tabletSpan: 12,
    mobileSpan: 12,
  }
}

export default function PageBuilderManagementPage() {
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [rows, setRows] = useState([])
  const [templates, setTemplates] = useState([])
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(createDefaultPage())
  const [jsonLayoutMode, setJsonLayoutMode] = useState(false)
  const [layoutJson, setLayoutJson] = useState('')
  const [copyMode, setCopyMode] = useState('layout')
  const [sharedLoading, setSharedLoading] = useState(false)
  const [sharedOptionsByType, setSharedOptionsByType] = useState({
    html: [],
    menu: [],
    'image-slider': [],
    image: [],
  })
  const [categoryOptions, setCategoryOptions] = useState([])
  const [showQuickSharedModal, setShowQuickSharedModal] = useState(false)
  const [quickSharedSaving, setQuickSharedSaving] = useState(false)
  const [quickSharedTarget, setQuickSharedTarget] = useState(null)
  const [quickSharedForm, setQuickSharedForm] = useState({ type: 'html', name: '', code: '' })
  const [collapsedRowsByKey, setCollapsedRowsByKey] = useState({})
  const [collapsedCellsByKey, setCollapsedCellsByKey] = useState({})
  const [menuInlineDraftByCell, setMenuInlineDraftByCell] = useState({})
  const [nestedLayoutDraftByCell, setNestedLayoutDraftByCell] = useState({})
  const [showFilePicker, setShowFilePicker] = useState(false)
  const [filePickerTarget, setFilePickerTarget] = useState({ mode: '', rowsPath: [], rowIndex: -1, cellIndex: -1, itemIndex: -1 })
  const [selectedNode, setSelectedNode] = useState({ kind: 'page', rowsPath: [], rowIndex: -1, cellIndex: -1 })
  const [showNavigator, setShowNavigator] = useState(true)
  const [showConfigPanel, setShowConfigPanel] = useState(true)
  const [previewMode, setPreviewMode] = useState('desktop')
  const [canvasPreviewOnly, setCanvasPreviewOnly] = useState(false)
  const initialLayoutSnapshotRef = useRef('')

  async function loadData() {
    setLoading(true)
    setError('')
    try {
      const [pagePayload, templatePayload] = await Promise.all([
        getBuilderPages({ page: 1, pageSize: 100 }),
        getBuilderTemplates(),
      ])
      setRows(normalizeBuilderListPayload(pagePayload))
      setTemplates(normalizeBuilderListPayload(templatePayload))
    } catch (requestError) {
      setRows([])
      setTemplates([])
      setError(getApiMessage(requestError, 'Không tải được Page Builder'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  async function loadSharedOptions() {
    setSharedLoading(true)
    try {
      const [sharedResult, categoryResult] = await Promise.allSettled([
        getSharedContents({ includeUsage: false }),
        getCategories({ page: 1, pageSize: 200, q: '' }),
      ])
      if (sharedResult.status !== 'fulfilled') {
        throw sharedResult.reason
      }
      const payload = sharedResult.value
      const categoryPayload = categoryResult.status === 'fulfilled' ? categoryResult.value : { data: [] }
      const rows = Array.isArray(payload?.data) ? payload.data : []
      const byType = {
        html: rows.filter((item) => item?.type === 'html'),
        menu: rows.filter((item) => item?.type === 'menu'),
        'image-slider': rows.filter((item) => item?.type === 'image-slider'),
        image: rows.filter((item) => item?.type === 'image'),
      }
      setSharedOptionsByType(byType)
      setCategoryOptions(Array.isArray(categoryPayload?.data) ? categoryPayload.data : [])
      if (categoryResult.status === 'rejected') {
        setError(getApiMessage(categoryResult.reason, 'Không tải được danh sách Category của tenant'))
      }
    } catch (requestError) {
      setSharedOptionsByType({ html: [], menu: [], 'image-slider': [], image: [] })
      setCategoryOptions([])
      setError(getApiMessage(requestError, 'Không tải được Shared Content'))
    } finally {
      setSharedLoading(false)
    }
  }

  function openCreate(template = null) {
    setEditingId(null)
    const layout = normalizeLayoutDefaults(template?.layout ? cloneLayout(template.layout) : createEmptyLayout())
    const next = createDefaultPage()
    next.layout = layout
    next.templateName = template?.templateName || ''
    setForm(next)
    initialLayoutSnapshotRef.current = JSON.stringify(next)
    setSelectedNode({ kind: 'page', rowsPath: [], rowIndex: -1, cellIndex: -1 })
    setLayoutJson(JSON.stringify(layout, null, 2))
    setCopyMode('layout')
    setShowModal(true)
    loadSharedOptions()
  }

  async function openEdit(row) {
    setError('')
    setSaving(true)
    try {
      const detail = await getBuilderPage(row.documentId || row.id, { preview: true })
      const page = detail?.data || detail
      setEditingId(page?.documentId || page?.id)
      const normalizedLayout = normalizeLayoutDefaults(page?.layout || createEmptyLayout())
      setForm({
        title: page?.title || '',
        slug: page?.slug || '',
        summary: page?.summary || '',
        status: page?.status || 'draft',
        isHome: Boolean(page?.isHome),
        isTemplate: Boolean(page?.isTemplate),
        templateName: page?.templateName || '',
        seoTitle: page?.seoTitle || '',
        seoDescription: page?.seoDescription || '',
        layout: normalizedLayout,
      })
      initialLayoutSnapshotRef.current = JSON.stringify({
        title: page?.title || '',
        slug: page?.slug || '',
        summary: page?.summary || '',
        status: page?.status || 'draft',
        isHome: Boolean(page?.isHome),
        isTemplate: Boolean(page?.isTemplate),
        templateName: page?.templateName || '',
        seoTitle: page?.seoTitle || '',
        seoDescription: page?.seoDescription || '',
        layout: normalizedLayout,
      })
      setSelectedNode({ kind: 'page', rowsPath: [], rowIndex: -1, cellIndex: -1 })
      setLayoutJson(JSON.stringify(normalizedLayout, null, 2))
      setShowModal(true)
      loadSharedOptions()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không tải được chi tiết Page'))
    } finally {
      setSaving(false)
    }
  }

  function closeModal() {
    if (saving) return
    setShowModal(false)
    setEditingId(null)
    setShowQuickSharedModal(false)
    setQuickSharedTarget(null)
    setCollapsedRowsByKey({})
    setCollapsedCellsByKey({})
    setMenuInlineDraftByCell({})
    setNestedLayoutDraftByCell({})
    setShowFilePicker(false)
    setFilePickerTarget({ mode: '', rowsPath: [], rowIndex: -1, cellIndex: -1, itemIndex: -1 })
    setSelectedNode({ kind: 'page', rowsPath: [], rowIndex: -1, cellIndex: -1 })
  }

  function updateLayout(updater) {
    setForm((current) => {
      const nextLayout = normalizeLayoutDefaults(updater(cloneLayout(current.layout)))
      setLayoutJson(JSON.stringify(nextLayout, null, 2))
      return { ...current, layout: nextLayout }
    })
  }

  function getRowsPathKey(rowsPath = []) {
    if (!Array.isArray(rowsPath) || rowsPath.length === 0) return 'root'
    return rowsPath.map((segment) => `${segment.rowIndex}:${segment.cellIndex}`).join('>')
  }

  function getCellKey(rowsPath = [], rowIndex, cellIndex) {
    return `${getRowsPathKey(rowsPath)}|${rowIndex}:${cellIndex}`
  }

  function mutateRowsAtPath(layout, rowsPath, mutator) {
    let rows = Array.isArray(layout.rows) ? layout.rows : []
    if (!Array.isArray(layout.rows)) layout.rows = rows
    for (const segment of rowsPath || []) {
      const row = rows?.[segment.rowIndex]
      const cell = row?.cells?.[segment.cellIndex]
      if (!cell) return
      if (!Array.isArray(cell.rows)) cell.rows = []
      rows = cell.rows
    }
    mutator(rows)
  }

  function getCellAtPath(layout, rowsPath, rowIndex, cellIndex) {
    let rows = Array.isArray(layout?.rows) ? layout.rows : []
    for (const segment of rowsPath || []) {
      const row = rows?.[segment.rowIndex]
      const cell = row?.cells?.[segment.cellIndex]
      rows = Array.isArray(cell?.rows) ? cell.rows : []
    }
    return rows?.[rowIndex]?.cells?.[cellIndex] || null
  }

  function addRow(rowsPath = []) {
    updateLayout((layout) => {
      mutateRowsAtPath(layout, rowsPath, (rows) => rows.push({
        id: createId('row'),
        style: {},
        responsive: createDefaultRowResponsive(),
        cells: [],
      }))
      return layout
    })
  }

  function addCell(rowsPathOrRowIndex, rowIndexMaybe) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexMaybe : rowsPathOrRowIndex
    updateLayout((layout) => {
      let row = null
      mutateRowsAtPath(layout, rowsPath, (rows) => { row = rows[rowIndex] })
      if (!row) return layout
      const cellId = createId('cell')
      row.cells.push({
        id: cellId,
        cellType: 'module',
        instanceId: createId('m'),
        moduleType: 'custom-html',
        params: { html: '' },
        bindings: {},
        actions: [],
        moduleConfig: {},
        rows: [],
        style: {},
        responsive: createDefaultCellResponsive(),
      })
      return layout
    })
  }

  function setCell(rowsPathOrRowIndex, rowIndexOrCellIndex, cellIndexOrPatch, maybePatch) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? cellIndexOrPatch : rowIndexOrCellIndex
    const patch = Array.isArray(rowsPathOrRowIndex) ? maybePatch : cellIndexOrPatch
    updateLayout((layout) => {
      const cell = getCellAtPath(layout, rowsPath, rowIndex, cellIndex)
      if (!cell) return layout
      Object.assign(cell, patch)
      const currentType = String(cell.cellType || '').toLowerCase() || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module')
      cell.cellType = currentType
      if (patch.moduleType) {
        const type = moduleRegistry[patch.moduleType]
        const initialState = buildModuleInitialState(type)
        cell.params = initialState.params
        cell.moduleConfig = initialState.moduleConfig
        cell.actions = []
        cell.bindings = initialState.bindings
        cell.cellType = 'module'
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'cellType')) {
        const nextType = String(patch.cellType || '').toLowerCase()
        if (nextType === 'layout') {
          cell.cellType = 'layout'
          if (!Array.isArray(cell.rows)) cell.rows = []
          if (cell.rows.length === 0 && cell.moduleType) {
            const movedModuleCell = {
              id: createId('cell'),
              cellType: 'module',
              instanceId: String(cell.instanceId || createId('m')),
              moduleType: cell.moduleType,
              params: { ...(cell.params || {}) },
              moduleConfig: { ...(cell.moduleConfig || {}) },
              bindings: { ...(cell.bindings || {}) },
              actions: Array.isArray(cell.actions) ? cell.actions : [],
              style: {},
              responsive: createDefaultCellResponsive(),
              rows: [],
            }
            cell.rows.push({
              id: createId('row'),
              style: {},
              responsive: createDefaultRowResponsive(),
              cells: [movedModuleCell],
            })
          }
          cell.moduleType = ''
          cell.moduleConfig = {}
          cell.params = {}
          cell.bindings = {}
          cell.actions = []
        } else if (nextType === 'module') {
          cell.cellType = 'module'
          const nestedRows = Array.isArray(cell.rows) ? cell.rows : []
          const singleRow = nestedRows.length === 1 ? nestedRows[0] : null
          const singleCell = singleRow && Array.isArray(singleRow.cells) && singleRow.cells.length === 1 ? singleRow.cells[0] : null
          if (singleCell && singleCell.moduleType) {
            cell.instanceId = singleCell.instanceId || cell.instanceId
            cell.moduleType = singleCell.moduleType
            cell.moduleConfig = singleCell.moduleConfig || {}
            cell.params = singleCell.params || {}
            cell.bindings = singleCell.bindings || {}
            cell.actions = Array.isArray(singleCell.actions) ? singleCell.actions : []
            cell.rows = []
          } else {
            cell.moduleType = cell.moduleType || 'custom-html'
            if (!cell.instanceId) cell.instanceId = createId('m')
            if (!cell.params || typeof cell.params !== 'object') {
              const initialState = buildModuleInitialState(moduleRegistry[cell.moduleType])
              cell.params = initialState.params
              cell.moduleConfig = { ...initialState.moduleConfig, ...(cell.moduleConfig || {}) }
            }
            cell.rows = []
          }
        }
      }
      return layout
    })
  }

  function setRow(rowsPathOrRowIndex, rowIndexOrPatch, maybePatch) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrPatch : rowsPathOrRowIndex
    const patch = Array.isArray(rowsPathOrRowIndex) ? maybePatch : rowIndexOrPatch
    updateLayout((layout) => {
      let row = null
      mutateRowsAtPath(layout, rowsPath, (rows) => { row = rows[rowIndex] })
      if (!row) return layout
      Object.assign(row, patch)
      return layout
    })
  }

  function removeCell(rowsPathOrRowIndex, rowIndexOrCellIndex, maybeCellIndex) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? maybeCellIndex : rowIndexOrCellIndex
    updateLayout((layout) => {
      mutateRowsAtPath(layout, rowsPath, (rows) => rows[rowIndex]?.cells.splice(cellIndex, 1))
      return layout
    })
  }

  function moveRow(rowsPathOrRowIndex, rowIndexOrDirection, maybeDirection) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrDirection : rowsPathOrRowIndex
    const direction = Array.isArray(rowsPathOrRowIndex) ? maybeDirection : rowIndexOrDirection
    updateLayout((layout) => {
      mutateRowsAtPath(layout, rowsPath, (rows) => {
        const nextRows = moveArrayItem(rows, rowIndex, direction)
        rows.splice(0, rows.length, ...nextRows)
      })
      return layout
    })
  }

  function moveCell(rowsPathOrRowIndex, rowIndexOrCellIndex, cellIndexOrDirection, maybeDirection) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? cellIndexOrDirection : rowIndexOrCellIndex
    const direction = Array.isArray(rowsPathOrRowIndex) ? maybeDirection : cellIndexOrDirection
    updateLayout((layout) => {
      let row = null
      mutateRowsAtPath(layout, rowsPath, (rows) => { row = rows[rowIndex] })
      if (!row) return layout
      row.cells = moveArrayItem(row.cells, cellIndex, direction)
      return layout
    })
  }

  function removeRow(rowsPathOrRowIndex, maybeRowIndex) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? maybeRowIndex : rowsPathOrRowIndex
    updateLayout((layout) => {
      mutateRowsAtPath(layout, rowsPath, (rows) => rows.splice(rowIndex, 1))
      return layout
    })
  }

  function applyLayoutJson() {
    try {
      const parsed = JSON.parse(layoutJson)
      const normalized = normalizeLayoutDefaults(parsed)
      setForm((current) => ({ ...current, layout: normalized }))
      setLayoutJson(JSON.stringify(normalized, null, 2))
      setError('')
    } catch (requestError) {
      setError('Layout JSON không hợp lệ')
    }
  }

  function getNestedRowsDraft(cell, rowsPath, rowIndex, cellIndex) {
    const key = getCellKey(rowsPath, rowIndex, cellIndex)
    if (Object.prototype.hasOwnProperty.call(nestedLayoutDraftByCell, key)) {
      return nestedLayoutDraftByCell[key]
    }
    return JSON.stringify(Array.isArray(cell?.rows) ? cell.rows : [], null, 2)
  }

  function applyNestedRowsDraft(rowsPath, rowIndex, cellIndex, cell) {
    const key = getCellKey(rowsPath, rowIndex, cellIndex)
    const raw = String(nestedLayoutDraftByCell[key] || '').trim()
    try {
      const parsed = raw ? JSON.parse(raw) : []
      const nestedRows = Array.isArray(parsed) ? parsed : []
      setCell(rowsPath, rowIndex, cellIndex, { rows: nestedRows })
      setError('')
    } catch (requestError) {
      setError('Nested layout JSON không hợp lệ')
    }
  }

  function addNestedRow(rowsPath, rowIndex, cellIndex) {
    const cell = getCellAtPath(form.layout, rowsPath, rowIndex, cellIndex)
    const nestedRows = Array.isArray(cell?.rows) ? [...cell.rows] : []
    nestedRows.push({
      id: createId('row'),
      style: {},
      responsive: createDefaultRowResponsive(),
      cells: [],
    })
    setCell(rowsPath, rowIndex, cellIndex, { rows: nestedRows, cellType: 'layout' })
  }

  function addNestedCell(rowsPath, rowIndex, cellIndex, nestedRowIndex) {
    const cell = getCellAtPath(form.layout, rowsPath, rowIndex, cellIndex)
    const nestedRows = Array.isArray(cell?.rows) ? [...cell.rows] : []
    const nestedRow = nestedRows[nestedRowIndex]
    if (!nestedRow) return
    const nextCells = Array.isArray(nestedRow.cells) ? [...nestedRow.cells] : []
    nextCells.push({
      id: createId('cell'),
      cellType: 'module',
      instanceId: createId('m'),
      moduleType: 'custom-html',
      params: { html: '' },
      moduleConfig: {},
      actions: [],
      bindings: {},
      style: {},
      responsive: createDefaultCellResponsive(),
      rows: [],
    })
    nestedRows[nestedRowIndex] = { ...nestedRow, cells: nextCells }
    setCell(rowsPath, rowIndex, cellIndex, { rows: nestedRows, cellType: 'layout' })
  }

  function getMenuDraftValue(cell, rowsPathOrRowIndex, rowIndexOrCellIndex, maybeCellIndex) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? maybeCellIndex : rowIndexOrCellIndex
    const key = getCellKey(rowsPath, rowIndex, cellIndex)
    if (Object.prototype.hasOwnProperty.call(menuInlineDraftByCell, key)) {
      return menuInlineDraftByCell[key]
    }
    const sourceItems = Array.isArray(cell?.moduleConfig?.inlineItems)
      ? cell.moduleConfig.inlineItems
      : Array.isArray(cell?.params?.inlineItems)
        ? cell.params.inlineItems
        : []
    return JSON.stringify(sourceItems, null, 2)
  }

  function applyMenuDraft(rowsPathOrRowIndex, rowIndexOrCellIndex, cellIndexOrCell, maybeCell) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? cellIndexOrCell : rowIndexOrCellIndex
    const cell = Array.isArray(rowsPathOrRowIndex) ? maybeCell : cellIndexOrCell
    const key = getCellKey(rowsPath, rowIndex, cellIndex)
    const raw = String(menuInlineDraftByCell[key] || '').trim()
    try {
      const parsed = raw ? JSON.parse(raw) : []
      const normalized = normalizeMenuItems(parsed)
      setCell(rowsPath, rowIndex, cellIndex, {
        moduleConfig: { ...(cell.moduleConfig || {}), inlineItems: normalized },
        params: { ...(cell.params || {}), inlineItems: normalized },
      })
      setError('')
    } catch (requestError) {
      setError('Inline Menu JSON không hợp lệ')
    }
  }

  function getSharedOptions(type) {
    const source = Array.isArray(sharedOptionsByType?.[type]) ? sharedOptionsByType[type] : []
    return source
  }

  function getSharedHtmlPreview(sharedCode) {
    const code = String(sharedCode || '').trim()
    if (!code) return ''
    const selected = getSharedOptions('html').find((item) => String(item?.code || '').trim() === code)
    return resolveCustomHtmlSharedContent(selected)
  }

  function getMenuPreviewItems(cell) {
    const sourceType = String(cell?.moduleConfig?.source || cell?.params?.source || 'inline')
    if (sourceType === 'shared') {
      const code = String(cell?.moduleConfig?.sharedCode || cell?.params?.sharedCode || '').trim()
      if (!code) return []
      const selected = getSharedOptions('menu').find((item) => String(item?.code || '') === code)
      const source = selected?.content?.items || selected?.content?.menuJournal || []
      return normalizeMenuItems(source)
    }
    if (sourceType === 'inline') {
      const source = Array.isArray(cell?.moduleConfig?.inlineItems)
        ? cell.moduleConfig.inlineItems
        : Array.isArray(cell?.params?.inlineItems)
          ? cell.params.inlineItems
          : []
      return normalizeMenuItems(source)
    }
    return []
  }

  function getImageContentFromCell(cell) {
    return {
      media: cell?.moduleConfig?.media || null,
      url: cell?.moduleConfig?.url || cell?.params?.fileAssetUrl || '',
      title: cell?.moduleConfig?.title || '',
      alt: cell?.moduleConfig?.alt || '',
      caption: cell?.moduleConfig?.caption || '',
      link: cell?.moduleConfig?.link || '',
      openInNewTab: cell?.moduleConfig?.openInNewTab === true,
    }
  }

  function getSliderItemsFromCell(cell) {
    if (Array.isArray(cell?.moduleConfig?.items)) return cell.moduleConfig.items
    if (Array.isArray(cell?.params?.items)) return cell.params.items
    return []
  }

  function setSliderItem(rowsPathOrRowIndex, rowIndexOrCellIndex, cellIndexOrItemIndex, itemIndexOrPatch, maybePatch) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? cellIndexOrItemIndex : rowIndexOrCellIndex
    const itemIndex = Array.isArray(rowsPathOrRowIndex) ? itemIndexOrPatch : cellIndexOrItemIndex
    const patch = Array.isArray(rowsPathOrRowIndex) ? maybePatch : itemIndexOrPatch
    const cell = getCellAtPath(form.layout, rowsPath, rowIndex, cellIndex)
    const currentItems = Array.isArray(cell?.moduleConfig?.items) ? [...cell.moduleConfig.items] : []
    const base = currentItems[itemIndex] && typeof currentItems[itemIndex] === 'object'
      ? currentItems[itemIndex]
      : { media: null, imageUrl: '', title: '', alt: '', caption: '', link: '', openInNewTab: false }
    currentItems[itemIndex] = { ...base, ...patch }
    setCell(rowsPath, rowIndex, cellIndex, { moduleConfig: { ...(cell?.moduleConfig || {}), items: currentItems } })
  }

  function addSliderItem(rowsPathOrRowIndex, rowIndexOrCellIndex, maybeCellIndex) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? maybeCellIndex : rowIndexOrCellIndex
    const cell = getCellAtPath(form.layout, rowsPath, rowIndex, cellIndex)
    const currentItems = Array.isArray(cell?.moduleConfig?.items) ? [...cell.moduleConfig.items] : []
    currentItems.push({ media: null, imageUrl: '', title: '', alt: '', caption: '', link: '', openInNewTab: false })
    setCell(rowsPath, rowIndex, cellIndex, { moduleConfig: { ...(cell?.moduleConfig || {}), items: currentItems } })
  }

  function removeSliderItem(rowsPathOrRowIndex, rowIndexOrCellIndex, cellIndexOrItemIndex, maybeItemIndex) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? cellIndexOrItemIndex : rowIndexOrCellIndex
    const itemIndex = Array.isArray(rowsPathOrRowIndex) ? maybeItemIndex : cellIndexOrItemIndex
    const cell = getCellAtPath(form.layout, rowsPath, rowIndex, cellIndex)
    const currentItems = Array.isArray(cell?.moduleConfig?.items) ? [...cell.moduleConfig.items] : []
    currentItems.splice(itemIndex, 1)
    setCell(rowsPath, rowIndex, cellIndex, { moduleConfig: { ...(cell?.moduleConfig || {}), items: currentItems } })
  }

  function openFilePicker(mode, rowsPathOrRowIndex, rowIndexOrCellIndex, cellIndexOrItemIndex = -1, maybeItemIndex = -1) {
    const rowsPath = Array.isArray(rowsPathOrRowIndex) ? rowsPathOrRowIndex : []
    const rowIndex = Array.isArray(rowsPathOrRowIndex) ? rowIndexOrCellIndex : rowsPathOrRowIndex
    const cellIndex = Array.isArray(rowsPathOrRowIndex) ? cellIndexOrItemIndex : rowIndexOrCellIndex
    const itemIndex = Array.isArray(rowsPathOrRowIndex) ? maybeItemIndex : cellIndexOrItemIndex
    setFilePickerTarget({ mode, rowsPath, rowIndex, cellIndex, itemIndex })
    setShowFilePicker(true)
  }

  function handleSelectFile(file) {
    const media = normalizeMediaReferenceInput({
      fileAssetId: file?.id,
      provider: file?.provider,
      mimeType: file?.mimeType,
      originalName: file?.originalName || file?.fileName,
      isPublic: file?.isPublic === true,
      url: file?.url || file?.resolvedUrl || '',
    })
    if (!media) return
    setShowFilePicker(false)

    if (filePickerTarget.mode === 'image-inline') {
      const cell = getCellAtPath(form.layout, filePickerTarget.rowsPath, filePickerTarget.rowIndex, filePickerTarget.cellIndex)
      setCell(filePickerTarget.rowsPath, filePickerTarget.rowIndex, filePickerTarget.cellIndex, {
        moduleConfig: {
          ...(cell?.moduleConfig || {}),
          media,
          url: getLegacyMediaUrl(media),
          alt: String(cell?.moduleConfig?.alt || file?.originalName || file?.fileName || ''),
        },
      })
      return
    }

    if (filePickerTarget.mode === 'slider-inline-item' && filePickerTarget.itemIndex >= 0) {
      setSliderItem(filePickerTarget.rowsPath, filePickerTarget.rowIndex, filePickerTarget.cellIndex, filePickerTarget.itemIndex, {
        media,
        imageUrl: getLegacyMediaUrl(media),
        alt: String(file?.originalName || file?.fileName || ''),
      })
    }
  }

  function openQuickSharedCreate(context) {
    setQuickSharedTarget(context)
    setQuickSharedForm({
      type: context?.type || 'html',
      name: '',
      code: '',
    })
    setShowQuickSharedModal(true)
  }

  async function saveQuickShared() {
    if (!quickSharedTarget) return
    const name = String(quickSharedForm.name || '').trim()
    if (!name) {
      setError('Tên Shared Content là bắt buộc')
      return
    }

    setQuickSharedSaving(true)
    setError('')
    try {
      const created = await createSharedContent({
        type: quickSharedForm.type,
        name,
        code: quickSharedForm.code,
        status: 'draft',
      })
      await loadSharedOptions()
      if (created?.code && quickSharedTarget?.rowIndex >= 0 && quickSharedTarget?.cellIndex >= 0) {
        setCell(quickSharedTarget.rowsPath || [], quickSharedTarget.rowIndex, quickSharedTarget.cellIndex, {
          moduleConfig: {
            ...(quickSharedTarget.moduleConfig || {}),
            source: 'shared',
            sharedCode: created.code,
          },
          params: {
            ...(quickSharedTarget.params || {}),
            source: 'shared',
            sharedCode: created.code,
          },
        })
      }
      setShowQuickSharedModal(false)
      setQuickSharedTarget(null)
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể tạo Shared Content'))
    } finally {
      setQuickSharedSaving(false)
    }
  }

  async function save() {
    if (!form.title.trim() || !form.slug.trim()) {
      setError('Title và slug là bắt buộc')
      return
    }
    setSaving(true)
    setError('')
    try {
      let layout = form.layout
      if (jsonLayoutMode) {
        layout = JSON.parse(layoutJson)
      }
      const payload = { ...form, slug: form.slug.trim().toLowerCase(), layout }
      const saved = editingId
        ? await updateBuilderPage(editingId, payload)
        : await createBuilderPage(payload)
      if (!saved?.id && !saved?.documentId) {
        throw new Error('API tạo/cập nhật Page không trả về Page đã lưu')
      }
      setSuccess(editingId ? 'Đã cập nhật Page Builder' : 'Đã tạo Page Builder')
      initialLayoutSnapshotRef.current = JSON.stringify(payload)
      closeModal()
      await loadData()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể lưu Page Builder'))
    } finally {
      setSaving(false)
    }
  }

  async function togglePublish(row) {
    setError('')
    try {
      if (row.status === 'published') await draftBuilderPage(row.documentId || row.id)
      else await publishBuilderPage(row.documentId || row.id)
      await loadData()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không đổi được trạng thái Page'))
    }
  }

  async function copyPage(row) {
    setError('')
    try {
      await copyBuilderPage(row.documentId || row.id, {
        title: `${row.title} copy`,
        slug: `${row.slug}-copy`,
        mode: copyMode,
      })
      setSuccess('Đã sao chép Page')
      await loadData()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không sao chép được Page'))
    }
  }

  async function removePage(row) {
    if (!window.confirm(`Xóa Page "${row.title}"?`)) return
    try {
      await deleteBuilderPage(row.documentId || row.id)
      await loadData()
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể xóa Page'))
    }
  }

  const layoutRows = useMemo(() => form.layout?.rows || [], [form.layout])
  const pageStyle = useMemo(() => ({
    ...createDefaultPageStyle(),
    ...(form.layout?.pageStyle && typeof form.layout.pageStyle === 'object' ? form.layout.pageStyle : {}),
  }), [form.layout])
  const isDirty = useMemo(() => {
    if (!showModal) return false
    try {
      return JSON.stringify(form) !== initialLayoutSnapshotRef.current
    } catch {
      return true
    }
  }, [form, showModal])

  useEffect(() => {
    if (!isDirty) return undefined
    const onBeforeUnload = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  function getRowsAtPath(layout, rowsPath = []) {
    let rows = Array.isArray(layout?.rows) ? layout.rows : []
    for (const segment of rowsPath) {
      const row = rows?.[segment.rowIndex]
      const cell = row?.cells?.[segment.cellIndex]
      rows = Array.isArray(cell?.rows) ? cell.rows : []
    }
    return rows
  }

  function getRowAtPath(layout, rowsPath = [], rowIndex = -1) {
    const rows = getRowsAtPath(layout, rowsPath)
    return rows?.[rowIndex] || null
  }

  function getSelectedEntity() {
    if (selectedNode.kind === 'page') return { kind: 'page', data: form }
    if (selectedNode.kind === 'row') {
      const row = getRowAtPath(form.layout, selectedNode.rowsPath, selectedNode.rowIndex)
      return { kind: 'row', data: row }
    }
    const cell = getCellAtPath(form.layout, selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex)
    if (!cell) return { kind: 'none', data: null }
    if (selectedNode.kind === 'module') return { kind: 'module', data: cell }
    return { kind: 'cell', data: cell }
  }

  function toggleRowCollapsed(key) {
    setCollapsedRowsByKey((current) => ({ ...current, [key]: !current[key] }))
  }

  function toggleCellCollapsed(key) {
    setCollapsedCellsByKey((current) => ({ ...current, [key]: !current[key] }))
  }

  function renderNestedRowsEditor(rows, rowsPath = [], depth = 1) {
    if (!Array.isArray(rows) || rows.length === 0) return null
    return rows.map((row, rowIndex) => {
      const rowKey = row?.id || `${getRowsPathKey(rowsPath)}-row-${rowIndex + 1}`
      const nextRowsPath = [...rowsPath]
      const rowCollapsed = collapsedRowsByKey[rowKey] === true
      return (
        <div key={rowKey} className='border rounded p-2 mt-2 bg-body-tertiary'>
          <div className='d-flex justify-content-between align-items-center mb-2'>
            <strong>{`Dòng con ${rowIndex + 1} (cấp ${depth})`}</strong>
            <div className='d-flex gap-1 flex-wrap'>
              <CButton size='sm' color='secondary' variant='outline' onClick={() => toggleRowCollapsed(rowKey)}>{rowCollapsed ? 'Mở' : 'Thu gọn'}</CButton>
              <CButton size='sm' color='secondary' variant='outline' disabled={rowIndex === 0} onClick={() => moveRow(rowsPath, rowIndex, -1)}>↑</CButton>
              <CButton size='sm' color='secondary' variant='outline' disabled={rowIndex === rows.length - 1} onClick={() => moveRow(rowsPath, rowIndex, 1)}>↓</CButton>
              <CButton size='sm' color='danger' variant='outline' onClick={() => removeRow(rowsPath, rowIndex)}>Xóa dòng</CButton>
              <CButton size='sm' color='success' variant='outline' onClick={() => addCell(rowsPath, rowIndex)}>+ Cột</CButton>
            </div>
          </div>
          {!rowCollapsed ? (
            <>
              <CRow className='g-2 mb-2'>
                <CCol md={3}><CFormSelect label='Outer width mode' value={row.responsive?.widthMode || 'full'} onChange={(event) => setRow(rowsPath, rowIndex, { responsive: { ...(row.responsive || {}), widthMode: event.target.value } })}><option value='full'>Full width</option><option value='contained'>Contained</option></CFormSelect></CCol>
                <CCol md={3}><CFormSelect label='Inner width mode' value={row.responsive?.contentWidthMode || 'inherit-page'} onChange={(event) => setRow(rowsPath, rowIndex, { responsive: { ...(row.responsive || {}), contentWidthMode: event.target.value } })}><option value='inherit-page'>Inherit Page</option><option value='full'>Full width</option><option value='custom'>Custom</option></CFormSelect></CCol>
                <CCol md={3}><CFormInput label='Cell gap' value={row.responsive?.cellGap || '0px'} onChange={(event) => setRow(rowsPath, rowIndex, { responsive: { ...(row.responsive || {}), cellGap: event.target.value } })} /></CCol>
                <CCol md={3}><CFormInput label='Outer background' value={row.style?.backgroundColor || ''} onChange={(event) => setRow(rowsPath, rowIndex, { style: { ...(row.style || {}), backgroundColor: event.target.value } })} /></CCol>
              </CRow>
              <CRow className='g-2'>
                {(row.cells || []).map((cell, cellIndex) => {
                  const cellKey = cell?.id || `${rowKey}-cell-${cellIndex + 1}`
                  const cellCollapsed = collapsedCellsByKey[cellKey] === true
                  const cellType = cell.cellType || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module')
                  const nestedPath = [...rowsPath, { rowIndex, cellIndex }]
                  return (
                    <CCol key={cellKey} xs={12}>
                      <div className='border rounded p-2 bg-white'>
                        <div className='d-flex justify-content-between align-items-center'>
                          <strong>{`Cột con ${cellIndex + 1}`}</strong>
                          <div className='d-flex gap-1 flex-wrap'>
                            <CButton size='sm' color='secondary' variant='outline' onClick={() => toggleCellCollapsed(cellKey)}>{cellCollapsed ? 'Mở' : 'Thu gọn'}</CButton>
                            <CButton size='sm' color='secondary' variant='outline' disabled={cellIndex === 0} onClick={() => moveCell(rowsPath, rowIndex, cellIndex, -1)}>←</CButton>
                            <CButton size='sm' color='secondary' variant='outline' disabled={cellIndex === (row.cells?.length || 0) - 1} onClick={() => moveCell(rowsPath, rowIndex, cellIndex, 1)}>→</CButton>
                            <CButton size='sm' color='danger' variant='outline' onClick={() => removeCell(rowsPath, rowIndex, cellIndex)}>Xóa</CButton>
                          </div>
                        </div>
                        {!cellCollapsed ? (
                          <>
                            <CRow className='g-2 mt-1'>
                              <CCol md={3}><CFormInput label='Desktop span' type='number' min={1} max={12} value={cell.responsive?.desktopSpan || 12} onChange={(event) => setCell(rowsPath, rowIndex, cellIndex, { responsive: { ...(cell.responsive || {}), desktopSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })} /></CCol>
                              <CCol md={3}><CFormInput label='Tablet span' type='number' min={1} max={12} value={cell.responsive?.tabletSpan || 12} onChange={(event) => setCell(rowsPath, rowIndex, cellIndex, { responsive: { ...(cell.responsive || {}), tabletSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })} /></CCol>
                              <CCol md={3}><CFormInput label='Mobile span' type='number' min={1} max={12} value={cell.responsive?.mobileSpan || 12} onChange={(event) => setCell(rowsPath, rowIndex, cellIndex, { responsive: { ...(cell.responsive || {}), mobileSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })} /></CCol>
                              <CCol md={3}><CFormSelect label='Cell type' value={cellType} onChange={(event) => setCell(rowsPath, rowIndex, cellIndex, { cellType: event.target.value })}><option value='module'>Module</option><option value='layout'>Nested layout</option></CFormSelect></CCol>
                            </CRow>
                            {cellType === 'module' ? (
                              <>
                                <CFormSelect className='mt-2' label='Module' value={cell.moduleType || 'custom-html'} onChange={(event) => setCell(rowsPath, rowIndex, cellIndex, { moduleType: event.target.value })}>
                                  {Object.entries(moduleRegistry).map(([key, item]) => <option key={key} value={key}>{item.name}</option>)}
                                </CFormSelect>
                                {cell.moduleType === 'custom-html' ? (
                                  <>
                                    <CFormSelect
                                      className='mt-2'
                                      label='Nguồn'
                                      value={resolveCustomHtmlSource(cell?.moduleConfig, cell?.params)}
                                      onChange={(event) => setCell(rowsPath, rowIndex, cellIndex, {
                                        moduleConfig: { ...(cell.moduleConfig || {}), source: event.target.value },
                                        params: { ...(cell.params || {}), source: event.target.value },
                                      })}
                                    >
                                      <option value='inline'>Inline</option>
                                      <option value='shared'>Shared HTML</option>
                                    </CFormSelect>
                                    {resolveCustomHtmlSource(cell?.moduleConfig, cell?.params) === 'shared' ? (
                                      <CFormSelect
                                        className='mt-2'
                                        label='Shared HTML'
                                        value={resolveCustomHtmlSharedCode(cell?.moduleConfig, cell?.params)}
                                        onChange={(event) => setCell(rowsPath, rowIndex, cellIndex, {
                                          moduleConfig: { ...(cell.moduleConfig || {}), sharedCode: event.target.value },
                                          params: { ...(cell.params || {}), sharedCode: event.target.value },
                                        })}
                                      >
                                        <option value=''>Chọn Shared HTML</option>
                                        {getSharedOptions('html').map((item) => (
                                          <option key={item.id} value={item.code}>{item.name} ({item.code})</option>
                                        ))}
                                      </CFormSelect>
                                    ) : (
                                      <CFormTextarea
                                        className='mt-2'
                                        rows={4}
                                        label='HTML inline'
                                        value={cell.moduleConfig?.html || cell.params?.html || ''}
                                        onChange={(event) => setCell(rowsPath, rowIndex, cellIndex, {
                                          moduleConfig: { ...(cell.moduleConfig || {}), html: event.target.value },
                                          params: { ...(cell.params || {}), html: event.target.value },
                                        })}
                                      />
                                    )}
                                  </>
                                ) : null}
                                <CFormTextarea
                                  className='mt-2'
                                  rows={4}
                                  label='Module config JSON'
                                  value={JSON.stringify(cell.moduleConfig || {}, null, 2)}
                                  onChange={(event) => {
                                    try {
                                      const moduleConfig = JSON.parse(event.target.value)
                                      if (moduleConfig && typeof moduleConfig === 'object') setCell(rowsPath, rowIndex, cellIndex, { moduleConfig })
                                    } catch {
                                      // Wait until JSON is valid.
                                    }
                                  }}
                                />
                                <CFormTextarea
                                  className='mt-2'
                                  rows={4}
                                  label='Params JSON'
                                  value={JSON.stringify(cell.params || {}, null, 2)}
                                  onChange={(event) => {
                                    try {
                                      const params = JSON.parse(event.target.value)
                                      if (params && typeof params === 'object') setCell(rowsPath, rowIndex, cellIndex, { params })
                                    } catch {
                                      // Wait until JSON is valid.
                                    }
                                  }}
                                />
                                <CFormTextarea
                                  className='mt-2'
                                  rows={4}
                                  label='Actions JSON'
                                  value={JSON.stringify(Array.isArray(cell.actions) ? cell.actions : [], null, 2)}
                                  onChange={(event) => {
                                    try {
                                      const actions = JSON.parse(event.target.value)
                                      if (Array.isArray(actions)) setCell(rowsPath, rowIndex, cellIndex, { actions })
                                    } catch {
                                      // Wait until JSON is valid.
                                    }
                                  }}
                                />
                              </>
                            ) : (
                              <div className='mt-2'>
                                <div className='d-flex gap-1 flex-wrap'>
                                  <CButton size='sm' color='success' variant='outline' onClick={() => addRow(nestedPath)}>+ Dòng con</CButton>
                                  {Array.isArray(cell.rows) && cell.rows.length > 0 ? (
                                    <CButton size='sm' color='secondary' variant='outline' onClick={() => setCell(rowsPath, rowIndex, cellIndex, { rows: [] })}>Xóa toàn bộ dòng con</CButton>
                                  ) : null}
                                </div>
                                {renderNestedRowsEditor(cell.rows || [], nestedPath, depth + 1)}
                              </div>
                            )}
                          </>
                        ) : null}
                      </div>
                    </CCol>
                  )
                })}
                {(row.cells || []).length === 0 ? (
                  <CCol xs={12}><CButton size='sm' color='success' variant='outline' onClick={() => addCell(rowsPath, rowIndex)}>+ Thêm cột</CButton></CCol>
                ) : null}
              </CRow>
            </>
          ) : null}
        </div>
      )
    })
  }

  function findCellPathById(rows, targetCellId, rowsPath = []) {
    for (let rowIndex = 0; rowIndex < (rows || []).length; rowIndex += 1) {
      const row = rows[rowIndex]
      for (let cellIndex = 0; cellIndex < (row?.cells || []).length; cellIndex += 1) {
        const cell = row.cells[cellIndex]
        if (String(cell?.id || '') === String(targetCellId || '')) return { rowsPath, rowIndex, cellIndex }
        if (Array.isArray(cell?.rows) && cell.rows.length > 0) {
          const found = findCellPathById(cell.rows, targetCellId, [...rowsPath, { rowIndex, cellIndex }])
          if (found) return found
        }
      }
    }
    return null
  }

  function findRowPathById(rows, targetRowId, rowsPath = []) {
    for (let rowIndex = 0; rowIndex < (rows || []).length; rowIndex += 1) {
      const row = rows[rowIndex]
      if (String(row?.id || '') === String(targetRowId || '')) return { rowsPath, rowIndex, cellIndex: -1 }
      for (let cellIndex = 0; cellIndex < (row?.cells || []).length; cellIndex += 1) {
        const cell = row.cells[cellIndex]
        if (Array.isArray(cell?.rows) && cell.rows.length > 0) {
          const found = findRowPathById(cell.rows, targetRowId, [...rowsPath, { rowIndex, cellIndex }])
          if (found) return found
        }
      }
    }
    return null
  }

  function handleCanvasSelect(event) {
    if (canvasPreviewOnly) return
    const target = event.target
    if (target.closest?.('a')) event.preventDefault()
    const cellNode = target.closest?.('[data-pb-cell-id]')
    if (cellNode) {
      const found = findCellPathById(form.layout?.rows || [], cellNode.getAttribute('data-pb-cell-id'), [])
      if (found) {
        setSelectedNode({ kind: 'cell', ...found })
        event.preventDefault()
        event.stopPropagation()
        return
      }
    }
    const rowNode = target.closest?.('[data-pb-row-id]')
    if (rowNode) {
      const found = findRowPathById(form.layout?.rows || [], rowNode.getAttribute('data-pb-row-id'), [])
      if (found) {
        setSelectedNode({ kind: 'row', ...found })
        event.preventDefault()
        event.stopPropagation()
      }
    }
  }

  function renderNavigatorRows(rows, rowsPath = [], depth = 0) {
    return (Array.isArray(rows) ? rows : []).map((row, rowIndex) => {
      const rowKey = row?.id || `${getRowsPathKey(rowsPath)}-row-${rowIndex + 1}`
      const rowCollapsed = collapsedRowsByKey[rowKey] === true
      const rowSelected = selectedNode.kind === 'row' && selectedNode.rowIndex === rowIndex && getRowsPathKey(selectedNode.rowsPath) === getRowsPathKey(rowsPath)
      return (
        <div key={rowKey} style={{ marginLeft: `${depth * 10}px` }} className='mb-2'>
          <div className={`d-flex align-items-center gap-1 p-1 rounded ${rowSelected ? 'bg-primary-subtle' : ''}`}>
            <CButton size='sm' color='secondary' variant='ghost' onClick={() => toggleRowCollapsed(rowKey)}>{rowCollapsed ? '+' : '-'}</CButton>
            <button type='button' className='btn btn-sm btn-link p-0 text-start text-decoration-none' onClick={() => setSelectedNode({ kind: 'row', rowsPath, rowIndex, cellIndex: -1 })}>{`Dòng ${rowIndex + 1}`}</button>
            <CButton size='sm' color='success' variant='ghost' title='Thêm cột' onClick={() => addCell(rowsPath, rowIndex)}>+Cột</CButton>
            <CButton size='sm' color='danger' variant='ghost' title='Xóa dòng' onClick={() => removeRow(rowsPath, rowIndex)}>×</CButton>
          </div>
          {!rowCollapsed ? (
            <div className='ms-2 mt-1'>
              {(row.cells || []).map((cell, cellIndex) => {
                const cellKey = cell?.id || `${rowKey}-cell-${cellIndex + 1}`
                const cellCollapsed = collapsedCellsByKey[cellKey] === true
                const cellType = cell.cellType || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module')
                const cellSelected = (selectedNode.kind === 'cell' || selectedNode.kind === 'module') && selectedNode.rowIndex === rowIndex && selectedNode.cellIndex === cellIndex && getRowsPathKey(selectedNode.rowsPath) === getRowsPathKey(rowsPath)
                const nextRowsPath = [...rowsPath, { rowIndex, cellIndex }]
                return (
                  <div key={cellKey} className='mb-1'>
                    <div className={`d-flex align-items-center gap-1 p-1 rounded ${cellSelected ? 'bg-info-subtle' : ''}`}>
                      <CButton size='sm' color='secondary' variant='ghost' onClick={() => toggleCellCollapsed(cellKey)}>{cellCollapsed ? '+' : '-'}</CButton>
                      <button type='button' className='btn btn-sm btn-link p-0 text-start text-decoration-none' onClick={() => setSelectedNode({ kind: 'cell', rowsPath, rowIndex, cellIndex })}>{`Cột ${cellIndex + 1} (${cell.responsive?.desktopSpan || 12}/12)`}</button>
                      {cellType === 'module' ? <CBadge color='secondary'>{cell.moduleType || 'chưa chọn'}</CBadge> : <CBadge color='warning'>nested</CBadge>}
                      {cellType === 'layout' ? <CButton size='sm' color='success' variant='ghost' title='Thêm dòng con' onClick={() => addRow(nextRowsPath)}>+Dòng</CButton> : null}
                    </div>
                    {!cellCollapsed && cellType === 'layout' ? renderNavigatorRows(cell.rows || [], nextRowsPath, depth + 1) : null}
                  </div>
                )
              })}
              {(row.cells || []).length === 0 ? <div className='small text-body-secondary border rounded p-2'>Row chưa có cột.</div> : null}
            </div>
          ) : null}
        </div>
      )
    })
  }

  function resolveSharedTypeByModuleCode(moduleCode) {
    if (moduleCode === 'custom-html') return 'html'
    if (moduleCode === 'menu') return 'menu'
    if (moduleCode === 'image-slider') return 'image-slider'
    if (moduleCode === 'image') return 'image'
    return ''
  }

  function setModuleConfigField(rowsPath, rowIndex, cellIndex, cell, fieldKey, fieldValue) {
    const nextModuleConfig = { ...(cell?.moduleConfig || {}), [fieldKey]: fieldValue }
    setCell(rowsPath, rowIndex, cellIndex, { moduleConfig: nextModuleConfig })
  }

  function setParameterBinding(rowsPath, rowIndex, cellIndex, cell, parameterName, binding) {
    const nextBindings = { ...(cell?.bindings || {}) }
    if (!binding) delete nextBindings[parameterName]
    else nextBindings[parameterName] = binding
    const nextParams = { ...(cell?.params || {}) }
    if (parameterName in nextParams) delete nextParams[parameterName]
    setCell(rowsPath, rowIndex, cellIndex, {
      bindings: nextBindings,
      params: nextParams,
    })
  }

  function renderArticleSourceEditor(cell, rowsPath, rowIndex, cellIndex) {
    const isList = String(cell?.moduleType || '') === 'category-article-list'
    const parameterName = isList ? 'categorySlug' : 'articleSlug'
    const binding = cell?.bindings?.[parameterName]
    const legacyValue = String(cell?.params?.[parameterName] || '').trim()
    const bindingSource = binding?.source === 'query' ? 'instanceQuery' : String(binding?.source || (legacyValue ? 'fixed' : (isList ? 'all' : 'fixed'))).trim()
    const fixedValue = binding?.source === 'fixed'
      ? String(binding?.value || '')
      : legacyValue

    function updateSource(nextSource) {
      if (nextSource === 'all') {
        setParameterBinding(rowsPath, rowIndex, cellIndex, cell, parameterName, null)
        return
      }
      if (nextSource === 'fixed') {
        setParameterBinding(rowsPath, rowIndex, cellIndex, cell, parameterName, {
          source: 'fixed',
          value: fixedValue,
        })
        return
      }
      setParameterBinding(rowsPath, rowIndex, cellIndex, cell, parameterName, {
        source: nextSource,
        key: parameterName,
      })
    }

    return (
      <CCard className='mt-2 border-primary-subtle'>
        <CCardHeader className='py-2 fw-semibold'>Nguồn dữ liệu Article</CCardHeader>
        <CCardBody>
          <CFormSelect
            label={isList ? 'Nguồn Category' : 'Nguồn Article'}
            value={bindingSource}
            onChange={(event) => updateSource(event.target.value)}
          >
            {isList ? <option value='all'>Tất cả bài viết đã xuất bản</option> : null}
            <option value='fixed'>{isList ? 'Category cố định' : 'Article cố định'}</option>
            <option value='route'>Route parameter</option>
            <option value='pageQuery'>Page query parameter</option>
            <option value='instanceQuery'>Instance query parameter</option>
          </CFormSelect>

          {bindingSource === 'fixed' ? (
            isList ? (
              <CFormSelect
                className='mt-2'
                label='Category của tenant'
                value={fixedValue}
                onChange={(event) => setParameterBinding(rowsPath, rowIndex, cellIndex, cell, parameterName, {
                  source: 'fixed',
                  value: event.target.value,
                })}
                disabled={sharedLoading}
              >
                <option value=''>-- Chọn Category --</option>
                {categoryOptions.map((item) => (
                  <option key={item.id} value={item.slug || ''}>{item.name || item.slug || `Category #${item.id}`}</option>
                ))}
              </CFormSelect>
            ) : (
              <CFormInput
                className='mt-2'
                label='Article slug'
                value={fixedValue}
                onChange={(event) => setParameterBinding(rowsPath, rowIndex, cellIndex, cell, parameterName, {
                  source: 'fixed',
                  value: event.target.value,
                })}
              />
            )
          ) : null}

          {['route', 'pageQuery', 'instanceQuery'].includes(bindingSource) ? (
            <CFormInput
              className='mt-2'
              label='Tên parameter'
              value={String(binding?.key || parameterName)}
              onChange={(event) => setParameterBinding(rowsPath, rowIndex, cellIndex, cell, parameterName, {
                source: bindingSource,
                key: event.target.value.trim() || parameterName,
              })}
            />
          ) : null}
        </CCardBody>
      </CCard>
    )
  }

  function renderModuleConfigurationEditor(cell, rowsPath, rowIndex, cellIndex) {
    const moduleCode = String(cell?.moduleType || '')
    const definition = moduleRegistry[moduleCode]
    if (!definition) {
      return <CAlert color='warning' className='mt-2 mb-0'>Module "{moduleCode || '(trống)'}" chưa đăng ký.</CAlert>
    }
    const configSchema = definition.configSchema && typeof definition.configSchema === 'object' ? definition.configSchema : {}
    const defaults = definition.defaults && typeof definition.defaults === 'object' ? definition.defaults : {}
    const sourceValue = String(cell?.moduleConfig?.source || defaults.source || '')

    return (
      <>
        {['category-article-list', 'article-detail'].includes(moduleCode)
          ? renderArticleSourceEditor(cell, rowsPath, rowIndex, cellIndex)
          : null}
        {Object.entries(configSchema).map(([fieldKey, fieldSchema]) => {
          if (!fieldSchema || typeof fieldSchema !== 'object') return null
          if (fieldSchema.requiredIf?.source === 'shared' && sourceValue !== 'shared') return null
          const currentValue = cell?.moduleConfig?.[fieldKey] ?? defaults[fieldKey]
          const fieldLabel = String(fieldKey)

          if (fieldSchema.type === 'boolean') {
            return (
              <CFormCheck
                key={fieldKey}
                className='mt-2'
                label={fieldLabel}
                checked={currentValue === true}
                onChange={(event) => setModuleConfigField(rowsPath, rowIndex, cellIndex, cell, fieldKey, event.target.checked)}
              />
            )
          }

          if (fieldSchema.type === 'enum' && Array.isArray(fieldSchema.enum)) {
            return (
              <CFormSelect
                key={fieldKey}
                className='mt-2'
                label={fieldLabel}
                value={String(currentValue ?? fieldSchema.default ?? '')}
                onChange={(event) => setModuleConfigField(rowsPath, rowIndex, cellIndex, cell, fieldKey, event.target.value)}
              >
                {fieldSchema.enum.map((optionValue) => <option key={String(optionValue)} value={String(optionValue)}>{String(optionValue)}</option>)}
              </CFormSelect>
            )
          }

          if (fieldSchema.type === 'json') {
            return (
              <CFormTextarea
                key={fieldKey}
                className='mt-2'
                rows={fieldKey === 'items' ? 8 : 6}
                label={`${fieldLabel} JSON`}
                value={JSON.stringify(currentValue ?? fieldSchema.default ?? (fieldKey === 'items' ? [] : {}), null, 2)}
                onChange={(event) => {
                  try {
                    const parsed = JSON.parse(event.target.value)
                    setModuleConfigField(rowsPath, rowIndex, cellIndex, cell, fieldKey, parsed)
                  } catch {
                    // Wait until JSON is valid.
                  }
                }}
              />
            )
          }

          if (fieldSchema.type === 'html') {
            return (
              <CFormTextarea
                key={fieldKey}
                className='mt-2'
                rows={12}
                label={fieldLabel}
                value={String(currentValue || '')}
                onChange={(event) => setModuleConfigField(rowsPath, rowIndex, cellIndex, cell, fieldKey, event.target.value)}
              />
            )
          }

          if (fieldKey === 'sharedCode') {
            const sharedType = resolveSharedTypeByModuleCode(moduleCode)
            const options = sharedType ? getSharedOptions(sharedType) : []
            return (
              <CFormSelect
                key={fieldKey}
                className='mt-2'
                label={fieldLabel}
                value={String(currentValue || '')}
                onChange={(event) => setModuleConfigField(rowsPath, rowIndex, cellIndex, cell, fieldKey, event.target.value)}
                disabled={sharedLoading}
              >
                <option value=''>Chọn Shared Content</option>
                {options.map((item) => <option key={item.id} value={item.code}>{item.name} ({item.code})</option>)}
              </CFormSelect>
            )
          }

          const inputType = fieldSchema.type === 'integer' || fieldSchema.type === 'number' ? 'number' : fieldSchema.type === 'color' ? 'color' : 'text'
          return (
            <CFormInput
              key={fieldKey}
              className='mt-2'
              type={inputType}
              label={fieldLabel}
              value={currentValue ?? ''}
              onChange={(event) => {
                if (fieldSchema.type === 'integer' || fieldSchema.type === 'number') {
                  const raw = event.target.value
                  const next = raw === '' ? '' : Number(raw)
                  setModuleConfigField(rowsPath, rowIndex, cellIndex, cell, fieldKey, Number.isNaN(next) ? '' : next)
                  return
                }
                setModuleConfigField(rowsPath, rowIndex, cellIndex, cell, fieldKey, event.target.value)
              }}
            />
          )
        })}
      </>
    )
  }

  if (showModal) {
    const selected = getSelectedEntity()
    const selectedCell = (selected.kind === 'cell' || selected.kind === 'module') ? selected.data : null
    const selectedCellType = selectedCell ? (selectedCell.cellType || (Array.isArray(selectedCell.rows) && selectedCell.rows.length > 0 ? 'layout' : 'module')) : 'module'
    return (
      <div className='page-builder-visual-editor' style={{ position: 'fixed', inset: 0, zIndex: 3000, background: '#fff', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div className='page-builder-editor-toolbar border-bottom px-3 py-2 d-flex align-items-center gap-2 flex-wrap' style={{ flex: '0 0 auto', position: 'sticky', top: 0, zIndex: 1, background: '#fff' }}>
          <CButton size='sm' color='secondary' variant='outline' onClick={() => { if (isDirty && !window.confirm('Bạn có thay đổi chưa lưu. Rời editor?')) return; closeModal() }}>
            ← Danh sách
          </CButton>
          <strong>{form.title || '(Chưa đặt tên)'}</strong>
          <CBadge color={form.status === 'published' ? 'success' : 'secondary'}>{form.status}</CBadge>
          <CBadge color={isDirty ? 'warning' : 'success'}>{isDirty ? 'Chưa lưu' : 'Đã lưu'}</CBadge>
          <CButton size='sm' color='secondary' variant='outline' onClick={() => setSelectedNode({ kind: 'page', rowsPath: [], rowIndex: -1, cellIndex: -1 })}>Page Settings</CButton>
          <CButton size='sm' color={previewMode === 'desktop' ? 'primary' : 'secondary'} variant='outline' onClick={() => setPreviewMode('desktop')}>Desktop</CButton>
          <CButton size='sm' color={previewMode === 'tablet' ? 'primary' : 'secondary'} variant='outline' onClick={() => setPreviewMode('tablet')}>Tablet</CButton>
          <CButton size='sm' color={previewMode === 'mobile' ? 'primary' : 'secondary'} variant='outline' onClick={() => setPreviewMode('mobile')}>Mobile</CButton>
          <CButton size='sm' color='secondary' variant='outline' onClick={() => setShowNavigator((value) => !value)}>{showNavigator ? 'Ẩn cây' : 'Hiện cây'}</CButton>
          <CButton size='sm' color='secondary' variant='outline' onClick={() => setShowConfigPanel((value) => !value)}>{showConfigPanel ? 'Ẩn panel' : 'Hiện panel'}</CButton>
          <CButton size='sm' color='primary' onClick={save} disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu Page'}</CButton>
          <CButton size='sm' color='success' variant='outline' onClick={() => togglePublish({ status: form.status, documentId: editingId, id: editingId })} disabled={!editingId}>Publish/Draft</CButton>
        </div>
        <div className='d-flex' style={{ flex: '1 1 auto', minHeight: 0, minWidth: 0, overflow: 'hidden' }}>
          {showNavigator ? (
            <div className='border-end p-2' style={{ flex: '0 0 320px', minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden' }}>
              <div className='d-flex justify-content-between align-items-center mb-2'>
                <strong>Structure Navigator</strong>
                <CButton size='sm' color='success' variant='outline' onClick={() => addRow([])}>+ Dòng</CButton>
              </div>
              {renderNavigatorRows(layoutRows, [], 0)}
            </div>
          ) : null}
          <div className='flex-grow-1 p-3' style={{ minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'auto' }}>
            <div
              className='mx-auto border rounded bg-white'
              style={{ width: previewMode === 'mobile' ? 390 : previewMode === 'tablet' ? 900 : '100%', maxWidth: '100%' }}
              onClickCapture={handleCanvasSelect}
            >
              <PageBuilderRuntimePage page={{ ...form, layout: form.layout }} editorMode />
            </div>
          </div>
          {showConfigPanel ? (
            <div className='border-start p-3' style={{ flex: '0 0 420px', minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden' }}>
              {selected.kind === 'page' ? (
                <CRow className='g-2'>
                  <CCol xs={12}><CFormInput label='Tiêu đề' value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} /></CCol>
                  <CCol xs={12}><CFormInput label='Slug' value={form.slug} onChange={(event) => setForm((current) => ({ ...current, slug: event.target.value }))} /></CCol>
                  <CCol xs={6}><CFormCheck label='Trang chủ' checked={form.isHome} onChange={(event) => setForm((current) => ({ ...current, isHome: event.target.checked }))} /></CCol>
                  <CCol xs={6}><CFormCheck label='Template' checked={form.isTemplate} onChange={(event) => setForm((current) => ({ ...current, isTemplate: event.target.checked }))} /></CCol>
                  <CCol xs={12}><CFormInput label='SEO title' value={form.seoTitle} onChange={(event) => setForm((current) => ({ ...current, seoTitle: event.target.value }))} /></CCol>
                  <CCol xs={12}><CFormTextarea label='SEO description' rows={3} value={form.seoDescription || form.summary || ''} onChange={(event) => setForm((current) => ({ ...current, seoDescription: event.target.value, summary: event.target.value }))} /></CCol>
                  <CCol xs={6}><CFormInput type='color' label='Background' value={pageStyle.backgroundColor || '#f4f6f9'} onChange={(event) => updateLayout((layout) => { layout.pageStyle = { ...(layout.pageStyle || {}), backgroundColor: event.target.value }; return layout })} /></CCol>
                  <CCol xs={6}><CFormInput label='Default max width' value={pageStyle.defaultContentMaxWidth || '1280px'} onChange={(event) => updateLayout((layout) => { layout.pageStyle = { ...(layout.pageStyle || {}), defaultContentMaxWidth: event.target.value }; return layout })} /></CCol>
                  <CCol xs={6}><CFormInput label='Default row gap' value={pageStyle.defaultRowGap || '0px'} onChange={(event) => updateLayout((layout) => { layout.pageStyle = { ...(layout.pageStyle || {}), defaultRowGap: event.target.value }; return layout })} /></CCol>
                  <CCol xs={6}><CFormInput label='Default gutter' value={pageStyle.defaultHorizontalGutter || '16px'} onChange={(event) => updateLayout((layout) => { layout.pageStyle = { ...(layout.pageStyle || {}), defaultHorizontalGutter: event.target.value }; return layout })} /></CCol>
                </CRow>
              ) : null}
              {selected.kind === 'row' && selected.data ? (
                <CRow className='g-2'>
                  <CCol xs={6}><CFormSelect label='Outer width mode' value={selected.data.responsive?.widthMode || 'full'} onChange={(event) => setRow(selectedNode.rowsPath, selectedNode.rowIndex, { responsive: { ...(selected.data.responsive || {}), widthMode: event.target.value } })}><option value='full'>Full</option><option value='contained'>Contained</option></CFormSelect></CCol>
                  <CCol xs={6}><CFormSelect label='Inner width mode' value={selected.data.responsive?.contentWidthMode || 'inherit-page'} onChange={(event) => setRow(selectedNode.rowsPath, selectedNode.rowIndex, { responsive: { ...(selected.data.responsive || {}), contentWidthMode: event.target.value } })}><option value='inherit-page'>Inherit</option><option value='full'>Full</option><option value='custom'>Custom</option></CFormSelect></CCol>
                  <CCol xs={6}><CFormInput label='Cell gap' value={selected.data.responsive?.cellGap || '0px'} onChange={(event) => setRow(selectedNode.rowsPath, selectedNode.rowIndex, { responsive: { ...(selected.data.responsive || {}), cellGap: event.target.value } })} /></CCol>
                  <CCol xs={6}><CFormInput label='Content max width' value={selected.data.responsive?.contentMaxWidth || ''} onChange={(event) => setRow(selectedNode.rowsPath, selectedNode.rowIndex, { responsive: { ...(selected.data.responsive || {}), contentMaxWidth: event.target.value } })} /></CCol>
                  <CCol xs={12}><CFormInput label='Background' value={selected.data.style?.backgroundColor || ''} onChange={(event) => setRow(selectedNode.rowsPath, selectedNode.rowIndex, { style: { ...(selected.data.style || {}), backgroundColor: event.target.value } })} /></CCol>
                  <CCol xs={6}><CFormInput label='Padding top' value={selected.data.style?.paddingTop || ''} onChange={(event) => setRow(selectedNode.rowsPath, selectedNode.rowIndex, { style: { ...(selected.data.style || {}), paddingTop: event.target.value } })} /></CCol>
                  <CCol xs={6}><CFormInput label='Padding bottom' value={selected.data.style?.paddingBottom || ''} onChange={(event) => setRow(selectedNode.rowsPath, selectedNode.rowIndex, { style: { ...(selected.data.style || {}), paddingBottom: event.target.value } })} /></CCol>
                </CRow>
              ) : null}
              {selectedCell ? (
                <CRow className='g-2'>
                  <CCol xs={4}><CFormInput label='Desktop' type='number' min={1} max={12} value={selectedCell.responsive?.desktopSpan || 12} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { responsive: { ...(selectedCell.responsive || {}), desktopSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })} /></CCol>
                  <CCol xs={4}><CFormInput label='Tablet' type='number' min={1} max={12} value={selectedCell.responsive?.tabletSpan || 12} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { responsive: { ...(selectedCell.responsive || {}), tabletSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })} /></CCol>
                  <CCol xs={4}><CFormInput label='Mobile' type='number' min={1} max={12} value={selectedCell.responsive?.mobileSpan || 12} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { responsive: { ...(selectedCell.responsive || {}), mobileSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })} /></CCol>
                  <CCol xs={12}><CFormSelect label='Cell type' value={selectedCellType} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { cellType: event.target.value })}><option value='module'>Module</option><option value='layout'>Nested layout</option></CFormSelect></CCol>
                  <CCol xs={6}><CFormInput label='Padding' value={selectedCell.style?.padding || ''} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { style: { ...(selectedCell.style || {}), padding: event.target.value } })} /></CCol>
                  <CCol xs={6}><CFormInput label='Background' value={selectedCell.style?.backgroundColor || ''} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { style: { ...(selectedCell.style || {}), backgroundColor: event.target.value } })} /></CCol>
                  <CCol xs={6}><CFormInput label='Border' value={selectedCell.style?.border || ''} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { style: { ...(selectedCell.style || {}), border: event.target.value } })} /></CCol>
                  <CCol xs={6}><CFormInput label='Radius' value={selectedCell.style?.borderRadius || ''} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { style: { ...(selectedCell.style || {}), borderRadius: event.target.value } })} /></CCol>
                  {selectedCellType === 'layout' ? (
                    <CCol xs={12}><CButton size='sm' color='success' variant='outline' onClick={() => addRow([...selectedNode.rowsPath, { rowIndex: selectedNode.rowIndex, cellIndex: selectedNode.cellIndex }])}>+ Dòng con</CButton></CCol>
                  ) : (
                    <>
                      <CCol xs={12}><CFormSelect label='Module' value={selectedCell.moduleType || 'custom-html'} onChange={(event) => setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { moduleType: event.target.value })}>{Object.entries(moduleRegistry).map(([key, item]) => <option key={key} value={key}>{item.name}</option>)}</CFormSelect></CCol>
                      <CCol xs={12}>{renderModuleConfigurationEditor(selectedCell, selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex)}</CCol>
                      <CCol xs={12}>
                        <details>
                          <summary>Nâng cao: module config/params/actions</summary>
                          <CFormTextarea className='mt-2' rows={5} label='Module config JSON' value={JSON.stringify(selectedCell.moduleConfig || {}, null, 2)} onChange={(event) => { try { const moduleConfig = JSON.parse(event.target.value); if (moduleConfig && typeof moduleConfig === 'object') setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { moduleConfig }) } catch {} }} />
                          <CFormTextarea className='mt-2' rows={5} label='Params JSON' value={JSON.stringify(selectedCell.params || {}, null, 2)} onChange={(event) => { try { const params = JSON.parse(event.target.value); if (params && typeof params === 'object') setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { params }) } catch {} }} />
                          <CFormTextarea className='mt-2' rows={5} label='Actions JSON' value={JSON.stringify(Array.isArray(selectedCell.actions) ? selectedCell.actions : [], null, 2)} onChange={(event) => { try { const actions = JSON.parse(event.target.value); if (Array.isArray(actions)) setCell(selectedNode.rowsPath, selectedNode.rowIndex, selectedNode.cellIndex, { actions }) } catch {} }} />
                        </details>
                      </CCol>
                    </>
                  )}
                </CRow>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <CRow className='g-4'>
      <CCol xs={12}>
        {error ? <CAlert color='danger' dismissible onClose={() => setError('')}>{error}</CAlert> : null}
        {success ? <CAlert color='success' dismissible onClose={() => setSuccess('')}>{success}</CAlert> : null}
        <CCard className='ai-card'>
          <CCardHeader className='d-flex justify-content-between align-items-center flex-wrap gap-2'>
            <strong>Page Builder</strong>
            <div className='d-flex gap-2'>
              <CFormSelect value={copyMode} onChange={(event) => setCopyMode(event.target.value)} style={{ width: 160 }}>
                <option value='layout'>Copy layout</option>
                <option value='full'>Copy layout + module</option>
              </CFormSelect>
              <CButton color='secondary' variant='outline' onClick={() => openCreate(null)}>Từ trống</CButton>
              {templates.map((template) => (
                <CButton key={template.id} color='secondary' variant='outline' onClick={() => openCreate(template)}>
                  Từ {template.templateName || template.title}
                </CButton>
              ))}
            </div>
          </CCardHeader>
          <CCardBody>
            {loading ? <div className='d-flex gap-2 align-items-center'><CSpinner size='sm' />Đang tải...</div> : (
              <CTable hover responsive align='middle'>
                <CTableHead>
                  <CTableRow>
                    <CTableHeaderCell>Title</CTableHeaderCell>
                    <CTableHeaderCell>Slug</CTableHeaderCell>
                    <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                    <CTableHeaderCell>Trang chủ</CTableHeaderCell>
                    <CTableHeaderCell>Hành động</CTableHeaderCell>
                  </CTableRow>
                </CTableHead>
                <CTableBody>
                  {rows.length === 0 ? <CTableRow><CTableDataCell colSpan={5} className='text-center text-body-secondary'>Chưa có Page.</CTableDataCell></CTableRow> : rows.map((row) => (
                    <CTableRow key={row.documentId || row.id}>
                      <CTableDataCell>{row.title}</CTableDataCell>
                      <CTableDataCell><code>{row.slug}</code></CTableDataCell>
                      <CTableDataCell>{row.status}</CTableDataCell>
                      <CTableDataCell>{row.isHome ? 'Có' : '—'}</CTableDataCell>
                      <CTableDataCell>
                        <div className='d-flex gap-1 flex-wrap'>
                          <CButton size='sm' color='info' variant='outline' onClick={() => openEdit(row)}>Sửa</CButton>
                          <CButton size='sm' color='primary' variant='outline' onClick={() => togglePublish(row)}>{row.status === 'published' ? 'Draft' : 'Publish'}</CButton>
                          <CButton size='sm' color='secondary' variant='outline' onClick={() => copyPage(row)}>Copy</CButton>
                          <CButton size='sm' color='danger' variant='outline' onClick={() => removePage(row)}>Xóa</CButton>
                        </div>
                      </CTableDataCell>
                    </CTableRow>
                  ))}
                </CTableBody>
              </CTable>
            )}
          </CCardBody>
        </CCard>
      </CCol>

      <CModal visible={showModal} backdrop='static' size='xl' onClose={closeModal} scrollable>
        <CModalHeader><CModalTitle>{editingId ? 'Sửa Page' : 'Tạo Page'}</CModalTitle></CModalHeader>
        <CModalBody>
          <CRow className='g-3'>
            <CCol md={6}><CFormInput label='Tiêu đề' value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} /></CCol>
            <CCol md={6}><CFormInput label='Slug' value={form.slug} onChange={(event) => setForm((current) => ({ ...current, slug: event.target.value }))} /></CCol>
            <CCol md={4}>
              <CFormLabel>Trạng thái</CFormLabel>
              <CFormSelect value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}>
                <option value='draft'>Draft</option>
                <option value='published'>Published</option>
                <option value='archived'>Archived</option>
              </CFormSelect>
            </CCol>
            <CCol md={4}><CFormCheck label='Trang chủ' checked={form.isHome} onChange={(event) => setForm((current) => ({ ...current, isHome: event.target.checked }))} /></CCol>
            <CCol md={4}><CFormCheck label='Là template' checked={form.isTemplate} onChange={(event) => setForm((current) => ({ ...current, isTemplate: event.target.checked }))} /></CCol>
            <CCol md={6}><CFormInput label='Template name' value={form.templateName} onChange={(event) => setForm((current) => ({ ...current, templateName: event.target.value }))} /></CCol>
            <CCol md={6}><CFormInput label='SEO title' value={form.seoTitle} onChange={(event) => setForm((current) => ({ ...current, seoTitle: event.target.value }))} /></CCol>
            <CCol xs={12}><CFormTextarea label='Tóm tắt / SEO description' rows={2} value={form.seoDescription || form.summary} onChange={(event) => setForm((current) => ({ ...current, summary: event.target.value, seoDescription: event.target.value }))} /></CCol>
            <CCol xs={12}>
              <div className='border rounded p-3'>
                <div className='fw-semibold mb-2'>Page Settings</div>
                <CRow className='g-2'>
                  <CCol md={4}>
                    <CFormInput
                      type='color'
                      label='Background'
                      value={pageStyle.backgroundColor || '#f4f6f9'}
                      onChange={(event) => updateLayout((layout) => {
                        layout.pageStyle = { ...(layout.pageStyle || {}), backgroundColor: event.target.value }
                        return layout
                      })}
                    />
                  </CCol>
                  <CCol md={4}>
                    <CFormSelect
                      label='Default content width'
                      value={PAGE_WIDTH_PRESETS.includes(pageStyle.defaultContentWidthMode) ? pageStyle.defaultContentWidthMode : 'custom'}
                      onChange={(event) => updateLayout((layout) => {
                        const nextMode = event.target.value
                        const maxWidth = nextMode === 'custom' ? (layout.pageStyle?.defaultContentMaxWidth || '1280px') : (nextMode === 'full' ? '' : nextMode)
                        layout.pageStyle = { ...(layout.pageStyle || {}), defaultContentWidthMode: nextMode, defaultContentMaxWidth: maxWidth }
                        return layout
                      })}
                    >
                      <option value='full'>Full width</option>
                      <option value='960px'>960px</option>
                      <option value='1140px'>1140px</option>
                      <option value='1200px'>1200px</option>
                      <option value='1280px'>1280px</option>
                      <option value='1440px'>1440px</option>
                      <option value='custom'>Custom</option>
                    </CFormSelect>
                  </CCol>
                  {(pageStyle.defaultContentWidthMode || 'custom') === 'custom' ? (
                    <CCol md={4}>
                      <CFormInput
                        label='Default content max-width'
                        value={pageStyle.defaultContentMaxWidth || '1280px'}
                        onChange={(event) => updateLayout((layout) => {
                          layout.pageStyle = { ...(layout.pageStyle || {}), defaultContentMaxWidth: event.target.value }
                          return layout
                        })}
                      />
                    </CCol>
                  ) : null}
                  <CCol md={4}>
                    <CFormSelect
                      label='Default content alignment'
                      value={pageStyle.defaultContentAlign || 'center'}
                      onChange={(event) => updateLayout((layout) => {
                        layout.pageStyle = { ...(layout.pageStyle || {}), defaultContentAlign: event.target.value }
                        return layout
                      })}
                    >
                      <option value='left'>Left</option>
                      <option value='center'>Center</option>
                      <option value='right'>Right</option>
                    </CFormSelect>
                  </CCol>
                  <CCol md={4}>
                    <CFormInput
                      label='Default row gap'
                      value={pageStyle.defaultRowGap || '0px'}
                      onChange={(event) => updateLayout((layout) => {
                        layout.pageStyle = { ...(layout.pageStyle || {}), defaultRowGap: event.target.value }
                        return layout
                      })}
                    />
                  </CCol>
                  <CCol md={4}>
                    <CFormInput
                      label='Default horizontal gutter'
                      value={pageStyle.defaultHorizontalGutter || '16px'}
                      onChange={(event) => updateLayout((layout) => {
                        layout.pageStyle = { ...(layout.pageStyle || {}), defaultHorizontalGutter: event.target.value }
                        return layout
                      })}
                    />
                  </CCol>
                  <CCol md={4}>
                    <CFormInput
                      label='Mobile horizontal gutter'
                      value={pageStyle.mobileHorizontalGutter || '12px'}
                      onChange={(event) => updateLayout((layout) => {
                        layout.pageStyle = { ...(layout.pageStyle || {}), mobileHorizontalGutter: event.target.value }
                        return layout
                      })}
                    />
                  </CCol>
                </CRow>
              </div>
            </CCol>

            <CCol xs={12} className='d-flex justify-content-between align-items-center'>
              <CFormCheck label='Chỉnh Layout JSON' checked={jsonLayoutMode} onChange={(event) => setJsonLayoutMode(event.target.checked)} />
              {jsonLayoutMode ? <CButton size='sm' color='primary' onClick={applyLayoutJson}>Áp dụng JSON</CButton> : <CButton size='sm' color='success' onClick={addRow}>+ Thêm dòng</CButton>}
            </CCol>

            {jsonLayoutMode ? (
              <CCol xs={12}>
                <CFormTextarea rows={20} value={layoutJson} onChange={(event) => setLayoutJson(event.target.value)} />
              </CCol>
            ) : (
              <CCol xs={12}>
                {layoutRows.map((row, rowIndex) => (
                  <div key={row.id} className='border rounded p-3 mb-3'>
                    <div className='d-flex justify-content-between align-items-center mb-2'>
                      <strong>Dòng {rowIndex + 1}</strong>
                      <div className='d-flex gap-1'>
                        <CButton size='sm' color='secondary' variant='outline' disabled={rowIndex === 0} onClick={() => moveRow(rowIndex, -1)}>↑</CButton>
                        <CButton size='sm' color='secondary' variant='outline' disabled={rowIndex === layoutRows.length - 1} onClick={() => moveRow(rowIndex, 1)}>↓</CButton>
                        <CButton size='sm' color='danger' variant='outline' onClick={() => removeRow(rowIndex)}>Xóa dòng</CButton>
                      </div>
                    </div>
                    <div className='border rounded p-2 mb-2 bg-light-subtle'>
                      <div className='small fw-semibold mb-2'>Row settings</div>
                      <CRow className='g-2'>
                        <CCol md={3}>
                          <CFormSelect
                            label='Outer width mode'
                            value={row.responsive?.widthMode || 'full'}
                            onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), widthMode: event.target.value } })}
                          >
                            <option value='full'>Full width</option>
                            <option value='contained'>Contained</option>
                          </CFormSelect>
                        </CCol>
                        <CCol md={3}>
                          <CFormInput
                            type='color'
                            label='Outer background'
                            value={row.style?.backgroundColor || '#ffffff'}
                            onChange={(event) => setRow(rowIndex, { style: { ...(row.style || {}), backgroundColor: event.target.value } })}
                          />
                        </CCol>
                        <CCol md={3}>
                          <CFormInput label='Outer padding top' value={row.style?.paddingTop || ''} onChange={(event) => setRow(rowIndex, { style: { ...(row.style || {}), paddingTop: event.target.value } })} />
                        </CCol>
                        <CCol md={3}>
                          <CFormInput label='Outer padding bottom' value={row.style?.paddingBottom || ''} onChange={(event) => setRow(rowIndex, { style: { ...(row.style || {}), paddingBottom: event.target.value } })} />
                        </CCol>
                        <CCol md={3}>
                          <CFormSelect
                            label='Inner width mode'
                            value={row.responsive?.contentWidthMode || 'inherit-page'}
                            onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), contentWidthMode: event.target.value } })}
                          >
                            <option value='inherit-page'>Inherit Page</option>
                            <option value='full'>Full width</option>
                            <option value='custom'>Custom</option>
                          </CFormSelect>
                        </CCol>
                        {(row.responsive?.contentWidthMode || 'inherit-page') === 'custom' ? (
                          <CCol md={3}>
                            <CFormInput label='Inner max width' value={row.responsive?.contentMaxWidth || ''} onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), contentMaxWidth: event.target.value } })} />
                          </CCol>
                        ) : null}
                        <CCol md={3}>
                          <CFormSelect
                            label='Inner align'
                            value={row.responsive?.contentAlign || 'inherit-page'}
                            onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), contentAlign: event.target.value } })}
                          >
                            <option value='inherit-page'>Inherit Page</option>
                            <option value='left'>Left</option>
                            <option value='center'>Center</option>
                            <option value='right'>Right</option>
                          </CFormSelect>
                        </CCol>
                        <CCol md={3}>
                          <CFormSelect
                            label='Horizontal gutter'
                            value={row.responsive?.gutterMode || 'inherit-page'}
                            onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), gutterMode: event.target.value } })}
                          >
                            <option value='inherit-page'>Inherit Page</option>
                            <option value='custom'>Custom</option>
                          </CFormSelect>
                        </CCol>
                        {(row.responsive?.gutterMode || 'inherit-page') === 'custom' ? (
                          <>
                            <CCol md={3}>
                              <CFormInput label='Desktop gutter' value={row.responsive?.horizontalGutter || ''} onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), horizontalGutter: event.target.value } })} />
                            </CCol>
                            <CCol md={3}>
                              <CFormInput label='Mobile gutter' value={row.responsive?.mobileHorizontalGutter || ''} onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), mobileHorizontalGutter: event.target.value } })} />
                            </CCol>
                          </>
                        ) : null}
                        <CCol md={3}>
                          <CFormInput label='Cell gap' value={row.responsive?.cellGap || '0px'} onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), cellGap: event.target.value } })} />
                        </CCol>
                        <CCol md={3}>
                          <CFormSelect
                            label='Vertical align'
                            value={row.responsive?.verticalAlign || 'top'}
                            onChange={(event) => setRow(rowIndex, { responsive: { ...(row.responsive || {}), verticalAlign: event.target.value } })}
                          >
                            <option value='top'>Top</option>
                            <option value='center'>Center</option>
                            <option value='bottom'>Bottom</option>
                            <option value='stretch'>Stretch</option>
                          </CFormSelect>
                        </CCol>
                      </CRow>
                    </div>
                    <CRow className='g-2'>
                      {(row.cells || []).map((cell, cellIndex) => (
                        <CCol key={cell.id} md={Math.max(3, Math.floor(12 / Math.max(1, row.cells.length)))}>
                          <div className='border rounded p-2 h-100'>
                            <CFormLabel>Instance {cell.instanceId}</CFormLabel>
                            <CFormSelect
                              className='mt-2'
                              label='Cell type'
                              value={cell.cellType || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module')}
                              onChange={(event) => setCell([], rowIndex, cellIndex, { cellType: event.target.value })}
                            >
                              <option value='module'>Module</option>
                              <option value='layout'>Nested layout</option>
                            </CFormSelect>
                            {(cell.cellType || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module')) === 'module' ? (
                              <CFormSelect className='mt-2' value={cell.moduleType} onChange={(event) => setCell([], rowIndex, cellIndex, { moduleType: event.target.value })}>
                                {Object.entries(moduleRegistry).map(([key, item]) => <option key={key} value={key}>{item.name}</option>)}
                              </CFormSelect>
                            ) : null}
                            {(cell.cellType || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module')) === 'layout' ? (
                              <div className='border rounded mt-2 p-2 bg-light-subtle'>
                                <div className='small fw-semibold mb-2'>Nested rows</div>
                                <div className='d-flex gap-1 flex-wrap mb-2'>
                                  <CButton size='sm' color='success' variant='outline' onClick={() => addRow([{ rowIndex, cellIndex }])}>+ Dòng con</CButton>
                                </div>
                                {renderNestedRowsEditor(Array.isArray(cell.rows) ? cell.rows : [], [{ rowIndex, cellIndex }], 1)}
                                <details className='mt-2'>
                                  <summary className='small text-muted'>Nâng cao: chỉnh nested JSON</summary>
                                  <CFormTextarea
                                    className='mt-2'
                                    rows={8}
                                    value={getNestedRowsDraft(cell, [], rowIndex, cellIndex)}
                                    onChange={(event) => {
                                      const key = getCellKey([], rowIndex, cellIndex)
                                      setNestedLayoutDraftByCell((current) => ({ ...current, [key]: event.target.value }))
                                    }}
                                  />
                                  <CButton size='sm' color='primary' variant='outline' className='mt-2' onClick={() => applyNestedRowsDraft([], rowIndex, cellIndex, cell)}>
                                    Áp dụng nested JSON
                                  </CButton>
                                </details>
                              </div>
                            ) : null}
                            {(cell.cellType || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module')) === 'module' ? (
                              <>
                            {cell.moduleType === 'custom-html' ? (
                              <>
                                <CFormSelect className='mt-2' label='Nguồn' value={resolveCustomHtmlSource(cell?.moduleConfig, cell?.params)} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, source: event.target.value }, params: { ...cell.params, source: event.target.value } })}>
                                  <option value='inline'>Inline</option>
                                  <option value='shared'>Shared HTML</option>
                                </CFormSelect>
                                {resolveCustomHtmlSource(cell?.moduleConfig, cell?.params) === 'shared' ? (
                                  <>
                                    <CFormSelect
                                      className='mt-2'
                                      label='Shared HTML'
                                      value={resolveCustomHtmlSharedCode(cell?.moduleConfig, cell?.params)}
                                      onChange={(event) => setCell(rowIndex, cellIndex, {
                                        moduleConfig: { ...cell.moduleConfig, sharedCode: event.target.value },
                                        params: { ...cell.params, sharedCode: event.target.value },
                                      })}
                                      disabled={sharedLoading}
                                    >
                                      <option value=''>Chọn Shared HTML</option>
                                      {getSharedOptions('html').map((item) => (
                                        <option key={item.id} value={item.code}>{item.name} ({item.code})</option>
                                      ))}
                                    </CFormSelect>
                                    <CButton
                                      size='sm'
                                      color='secondary'
                                      variant='outline'
                                      className='mt-2'
                                      onClick={() => openQuickSharedCreate({
                                        type: 'html',
                                        rowIndex,
                                        cellIndex,
                                        moduleConfig: cell.moduleConfig,
                                        params: cell.params,
                                      })}
                                    >
                                      + Tạo Shared HTML
                                    </CButton>
                                    {resolveCustomHtmlSharedCode(cell?.moduleConfig, cell?.params) ? (
                                      <CFormTextarea
                                        className='mt-2'
                                        rows={5}
                                        label='Preview Shared HTML (read-only)'
                                        value={getSharedHtmlPreview(resolveCustomHtmlSharedCode(cell?.moduleConfig, cell?.params))}
                                        readOnly
                                      />
                                    ) : null}
                                  </>
                                ) : (
                                  <CFormTextarea
                                    className='mt-2'
                                    rows={5}
                                    value={cell.moduleConfig?.html || cell.params?.html || ''}
                                    onChange={(event) => setCell(rowIndex, cellIndex, {
                                      moduleConfig: { ...cell.moduleConfig, html: event.target.value },
                                      params: { ...cell.params, html: event.target.value },
                                    })}
                                  />
                                )}
                              </>
                            ) : null}
                            {cell.moduleType === 'menu' ? (
                              <>
                                <CFormSelect className='mt-2' label='Nguồn Menu' value={cell.moduleConfig?.source || cell.params?.source || 'inline'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, source: event.target.value }, params: { ...cell.params, source: event.target.value } })}>
                                  <option value='inline'>Inline</option>
                                  <option value='tenant-config'>Tenant config</option>
                                  <option value='shared'>Shared Menu</option>
                                </CFormSelect>
                                {(cell.moduleConfig?.source || cell.params?.source || 'inline') === 'shared' ? (
                                  <>
                                    <CFormSelect
                                      className='mt-2'
                                      label='Shared Menu'
                                      value={cell.moduleConfig?.sharedCode || cell.params?.sharedCode || ''}
                                      onChange={(event) => setCell(rowIndex, cellIndex, {
                                        moduleConfig: { ...cell.moduleConfig, sharedCode: event.target.value },
                                        params: { ...cell.params, sharedCode: event.target.value },
                                      })}
                                      disabled={sharedLoading}
                                    >
                                      <option value=''>Chọn Shared Menu</option>
                                      {getSharedOptions('menu').map((item) => (
                                        <option key={item.id} value={item.code}>{item.name} ({item.code})</option>
                                      ))}
                                    </CFormSelect>
                                    <CButton
                                      size='sm'
                                      color='secondary'
                                      variant='outline'
                                      className='mt-2'
                                      onClick={() => openQuickSharedCreate({
                                        type: 'menu',
                                        rowIndex,
                                        cellIndex,
                                        moduleConfig: cell.moduleConfig,
                                        params: cell.params,
                                      })}
                                    >
                                      + Tạo Shared Menu
                                    </CButton>
                                  </>
                                ) : (cell.moduleConfig?.source || cell.params?.source || 'inline') === 'inline' ? (
                                  <>
                                    <CFormTextarea
                                      className='mt-2'
                                      rows={7}
                                      label='Inline menu JSON'
                                      value={getMenuDraftValue(cell, rowIndex, cellIndex)}
                                      onChange={(event) => {
                                        const key = getCellKey(rowIndex, cellIndex)
                                        setMenuInlineDraftByCell((current) => ({ ...current, [key]: event.target.value }))
                                      }}
                                    />
                                    <CButton size='sm' color='primary' variant='outline' className='mt-2' onClick={() => applyMenuDraft(rowIndex, cellIndex, cell)}>
                                      Áp dụng JSON
                                    </CButton>
                                  </>
                                ) : (
                                  <CFormInput className='mt-2' label='Tenant config key' value={cell.params?.configKey || 'menuJournal'} onChange={(event) => setCell(rowIndex, cellIndex, { params: { ...cell.params, configKey: event.target.value } })} />
                                )}
                                <CRow className='g-2 mt-1'>
                                  <CCol xs={6}>
                                    <CFormSelect
                                      label='Layout'
                                      value={cell.moduleConfig?.layout || 'horizontal'}
                                      onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, layout: event.target.value } })}
                                    >
                                      <option value='horizontal'>Horizontal</option>
                                      <option value='vertical'>Vertical</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormSelect
                                      label='Align'
                                      value={cell.moduleConfig?.align || 'left'}
                                      onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, align: event.target.value } })}
                                    >
                                      <option value='left'>Left</option>
                                      <option value='center'>Center</option>
                                      <option value='right'>Right</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput label='Max width' value={cell.moduleConfig?.maxWidth || '1280px'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, maxWidth: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput label='Item height' value={cell.moduleConfig?.itemHeight || '48px'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, itemHeight: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput label='Khoảng cách item' value={cell.moduleConfig?.itemSpacing || '16px'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, itemSpacing: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput label='Font size' value={cell.moduleConfig?.fontSize || '14px'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, fontSize: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput label='Font weight' value={cell.moduleConfig?.fontWeight || '600'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, fontWeight: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput type='color' label='Màu nền' value={cell.moduleConfig?.backgroundColor || '#16458b'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, backgroundColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput type='color' label='Màu chữ' value={cell.moduleConfig?.textColor || '#ffffff'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, textColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput type='color' label='Hover nền' value={cell.moduleConfig?.hoverBackgroundColor || '#2563eb'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, hoverBackgroundColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput type='color' label='Hover chữ' value={cell.moduleConfig?.hoverTextColor || '#ffffff'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, hoverTextColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput type='color' label='Nền submenu' value={cell.moduleConfig?.submenuBackgroundColor || '#ffffff'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, submenuBackgroundColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput type='color' label='Chữ submenu' value={cell.moduleConfig?.submenuTextColor || '#16458b'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, submenuTextColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={12}>
                                    <div className='d-flex flex-wrap gap-3'>
                                      <CFormCheck label='Sticky' checked={cell.moduleConfig?.sticky === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, sticky: event.target.checked } })} />
                                      <CFormCheck label='Home icon' checked={cell.moduleConfig?.showHomeIcon === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showHomeIcon: event.target.checked } })} />
                                      <CFormCheck label='Khu vực account' checked={cell.moduleConfig?.showAccount === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showAccount: event.target.checked } })} />
                                    </div>
                                  </CCol>
                                </CRow>
                                <div className='border rounded mt-2 p-2 bg-light'>
                                  <div className='small fw-semibold mb-2'>Preview</div>
                                  <PageBuilderMenuModuleRenderer
                                    menuItems={getMenuPreviewItems(cell)}
                                    config={cell.moduleConfig || {}}
                                    tenantContext={{ tenantCode: '' }}
                                  />
                                </div>
                              </>
                            ) : null}
                            {cell.moduleType === 'category-article-list' ? (
                              <>
                                <CFormSelect
                                  className='mt-2'
                                  label='Category cố định'
                                  value={cell.params?.categorySlug || ''}
                                  onChange={(event) => setCell(rowIndex, cellIndex, { params: { ...cell.params, categorySlug: event.target.value } })}
                                >
                                  <option value=''>-- Tất cả category --</option>
                                  {categoryOptions.map((item) => (
                                    <option key={item.id} value={item.slug || ''}>{item.name || item.slug || `Category #${item.id}`}</option>
                                  ))}
                                </CFormSelect>
                                <CFormInput className='mt-2' label='Page size' type='number' value={cell.moduleConfig?.pageSize || 10} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, pageSize: Number(event.target.value) || 10 } })} />
                                <CFormSelect
                                  className='mt-2'
                                  label='Display mode'
                                  value={cell.moduleConfig?.displayMode || 'list'}
                                  onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, displayMode: event.target.value } })}
                                >
                                  <option value='featured'>Featured</option>
                                  <option value='list'>List</option>
                                  <option value='text-list'>Text List</option>
                                  <option value='grid'>Grid</option>
                                </CFormSelect>
                                <CRow className='g-2 mt-1'>
                                  <CCol md={6}>
                                    <CFormInput className='mt-2' label='Module title' value={cell.moduleConfig?.moduleTitle || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, moduleTitle: event.target.value } })} />
                                  </CCol>
                                  <CCol md={6}>
                                    <CFormInput className='mt-2' label='Detail page path' placeholder='/page/chi-tiet' value={cell.moduleConfig?.detailPagePath || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, detailPagePath: event.target.value } })} />
                                  </CCol>
                                  <CCol md={6}>
                                    <CFormInput className='mt-2' label='Read more path' placeholder='/page/danh-sach' value={cell.moduleConfig?.readMorePagePath || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, readMorePagePath: event.target.value } })} />
                                  </CCol>
                                  <CCol md={6}>
                                    <CFormInput className='mt-2' label='Read more label' value={cell.moduleConfig?.readMoreLabel || 'Xem thêm'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, readMoreLabel: event.target.value } })} />
                                  </CCol>
                                </CRow>
                                <CFormInput className='mt-2' label='Slug loại trừ (phân tách dấu phẩy)' value={cell.moduleConfig?.excludeArticleSlugs || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, excludeArticleSlugs: event.target.value } })} />
                                <CFormInput className='mt-2' label='Default cover URL' value={cell.moduleConfig?.defaultCoverUrl || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, defaultCoverUrl: event.target.value } })} />
                                <div className='d-flex flex-wrap gap-3 mt-2'>
                                  <CFormCheck label='Hiện tiêu đề module' checked={cell.moduleConfig?.showModuleTitle === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showModuleTitle: event.target.checked } })} />
                                  <CFormCheck label='Dùng tên category làm tiêu đề' checked={cell.moduleConfig?.useCategoryTitle === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, useCategoryTitle: event.target.checked } })} />
                                  <CFormCheck label='Hiện tìm kiếm' checked={cell.moduleConfig?.showSearch !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showSearch: event.target.checked } })} />
                                  <CFormCheck label='Hiện phân trang' checked={cell.moduleConfig?.showPagination !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showPagination: event.target.checked } })} />
                                  <CFormCheck label='Hiện cover' checked={cell.moduleConfig?.showCover !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showCover: event.target.checked } })} />
                                  <CFormCheck label='Hiện mô tả' checked={cell.moduleConfig?.showSummary !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showSummary: event.target.checked } })} />
                                  <CFormCheck label='Hiện ngày đăng' checked={cell.moduleConfig?.showPublishDate !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showPublishDate: event.target.checked } })} />
                                  <CFormCheck label='Hiện tác giả' checked={cell.moduleConfig?.showAuthor === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showAuthor: event.target.checked } })} />
                                  <CFormCheck label='Hiện category' checked={cell.moduleConfig?.showCategory === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showCategory: event.target.checked } })} />
                                  <CFormCheck label='Hiện phân cách item' checked={cell.moduleConfig?.showItemDivider === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showItemDivider: event.target.checked } })} />
                                  <CFormCheck label='Nút xem thêm' checked={cell.moduleConfig?.showReadMoreButton === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showReadMoreButton: event.target.checked } })} />
                                  <CFormCheck label='Truyền categorySlug sang detail' checked={cell.moduleConfig?.passCategoryToDetail !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, passCategoryToDetail: event.target.checked } })} />
                                  <CFormCheck label='Truyền categorySlug sang xem thêm' checked={cell.moduleConfig?.passCategoryToReadMore !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, passCategoryToReadMore: event.target.checked } })} />
                                </div>
                              </>
                            ) : null}
                            {cell.moduleType === 'article-detail' ? (
                              <>
                                <CFormInput className='mt-2' label='Article slug' value={cell.params?.articleSlug || ''} onChange={(event) => setCell(rowIndex, cellIndex, { params: { ...cell.params, articleSlug: event.target.value } })} />
                                <CRow className='g-2 mt-1'>
                                  <CCol md={4}>
                                    <CFormInput className='mt-2' label='Title font size' value={cell.moduleConfig?.titleFontSize || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, titleFontSize: event.target.value } })} />
                                  </CCol>
                                  <CCol md={4}>
                                    <CFormInput className='mt-2' label='Title weight' value={cell.moduleConfig?.titleFontWeight || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, titleFontWeight: event.target.value } })} />
                                  </CCol>
                                  <CCol md={4}>
                                    <CFormInput className='mt-2' type='color' label='Title color' value={cell.moduleConfig?.titleColor || '#000000'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, titleColor: event.target.value } })} />
                                  </CCol>
                                </CRow>
                                <CFormInput className='mt-2' label='Khoảng cách giữa block' value={cell.moduleConfig?.blockGap || '16px'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, blockGap: event.target.value } })} />
                                <div className='d-flex flex-wrap gap-3 mt-2'>
                                  <CFormCheck label='Hiện tiêu đề' checked={cell.moduleConfig?.showTitle !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showTitle: event.target.checked } })} />
                                  <CFormCheck label='Hiện ngày đăng' checked={cell.moduleConfig?.showPublishedAt !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showPublishedAt: event.target.checked } })} />
                                  <CFormCheck label='Hiện ngày cập nhật' checked={cell.moduleConfig?.showUpdatedAt === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showUpdatedAt: event.target.checked } })} />
                                  <CFormCheck label='Hiện tác giả' checked={cell.moduleConfig?.showAuthor === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showAuthor: event.target.checked } })} />
                                  <CFormCheck label='Hiện category' checked={cell.moduleConfig?.showCategory === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showCategory: event.target.checked } })} />
                                  <CFormCheck label='Hiện mô tả' checked={cell.moduleConfig?.showSummary === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showSummary: event.target.checked } })} />
                                  <CFormCheck label='Hiện cover' checked={cell.moduleConfig?.showCover === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showCover: event.target.checked } })} />
                                  <CFormCheck label='Hiện nội dung' checked={cell.moduleConfig?.showContent !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showContent: event.target.checked } })} />
                                </div>
                              </>
                            ) : null}
                            {cell.moduleType === 'resource-list' ? (
                              <CFormInput className='mt-2' label='Resource category slug' value={cell.params?.categorySlug || ''} onChange={(event) => setCell(rowIndex, cellIndex, { params: { ...cell.params, categorySlug: event.target.value } })} />
                            ) : null}
                            {cell.moduleType === 'image' ? (
                              <>
                                <CFormSelect className='mt-2' label='Nguồn ảnh' value={cell.moduleConfig?.source || 'inline'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, source: event.target.value }, params: { ...cell.params, source: event.target.value } })}>
                                  <option value='inline'>Inline</option>
                                  <option value='shared'>Shared Image</option>
                                </CFormSelect>
                                {cell.moduleConfig?.source === 'shared' ? (
                                  <>
                                    <CFormSelect
                                      className='mt-2'
                                      label='Shared Image'
                                      value={cell.moduleConfig?.sharedCode || cell.params?.sharedCode || ''}
                                      onChange={(event) => setCell(rowIndex, cellIndex, {
                                        moduleConfig: { ...cell.moduleConfig, sharedCode: event.target.value },
                                        params: { ...cell.params, sharedCode: event.target.value },
                                      })}
                                      disabled={sharedLoading}
                                    >
                                      <option value=''>Chọn Shared Image</option>
                                      {getSharedOptions('image').map((item) => (
                                        <option key={item.id} value={item.code}>{item.name} ({item.code})</option>
                                      ))}
                                    </CFormSelect>
                                    <CButton
                                      size='sm'
                                      color='secondary'
                                      variant='outline'
                                      className='mt-2'
                                      onClick={() => openQuickSharedCreate({
                                        type: 'image',
                                        rowIndex,
                                        cellIndex,
                                        moduleConfig: cell.moduleConfig,
                                        params: cell.params,
                                      })}
                                    >
                                      + Tạo Shared Image
                                    </CButton>
                                  </>
                                ) : (
                                  <>
                                    <CFormInput className='mt-2' label='Image URL (external)' value={cell.moduleConfig?.url || cell.params?.fileAssetUrl || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, url: event.target.value, media: normalizeMediaReferenceInput(event.target.value) } })} />
                                    <CButton size='sm' color='secondary' variant='outline' className='mt-2' onClick={() => openFilePicker('image-inline', rowIndex, cellIndex)}>
                                      Chọn từ Tenant Storage
                                    </CButton>
                                  </>
                                )}
                                {cell.moduleConfig?.media?.kind === 'file-asset' && cell.moduleConfig?.media?.isPublic === false ? (
                                  <CAlert color='warning' className='mt-2 py-2 mb-0'>Ảnh private có thể không hiển thị trên trang public khi chưa đăng nhập.</CAlert>
                                ) : null}
                                <CFormInput className='mt-2' label='Tiêu đề' value={cell.moduleConfig?.title || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, title: event.target.value } })} />
                                <CFormInput className='mt-2' label='Alt text' value={cell.moduleConfig?.alt || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, alt: event.target.value } })} />
                                <CFormInput className='mt-2' label='Caption' value={cell.moduleConfig?.caption || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, caption: event.target.value } })} />
                                <CFormInput className='mt-2' label='Link (URL hoặc route)' value={cell.moduleConfig?.link || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, link: event.target.value } })} />
                                <CFormCheck className='mt-2' label='Mở link tab mới' checked={cell.moduleConfig?.openInNewTab === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, openInNewTab: event.target.checked } })} />
                                <CRow className='g-2 mt-1'>
                                  <CCol xs={6}>
                                    <CFormSelect label='Object fit' value={cell.moduleConfig?.objectFit || 'contain'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, objectFit: event.target.value } })}>
                                      <option value='contain'>contain</option>
                                      <option value='cover'>cover</option>
                                      <option value='fill'>fill</option>
                                      <option value='none'>none</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormSelect label='Object position' value={cell.moduleConfig?.objectPosition || 'center'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, objectPosition: event.target.value } })}>
                                      <option value='center'>center</option>
                                      <option value='top'>top</option>
                                      <option value='bottom'>bottom</option>
                                      <option value='left'>left</option>
                                      <option value='right'>right</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormSelect label='Align' value={cell.moduleConfig?.align || 'center'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, align: event.target.value } })}>
                                      <option value='left'>left</option>
                                      <option value='center'>center</option>
                                      <option value='right'>right</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormSelect label='Aspect ratio' value={cell.moduleConfig?.aspectRatio || 'auto'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, aspectRatio: event.target.value } })}>
                                      <option value='auto'>Original / Auto</option>
                                      <option value='1:1'>1:1</option>
                                      <option value='4:3'>4:3</option>
                                      <option value='16:9'>16:9</option>
                                      <option value='3:1'>3:1</option>
                                      <option value='4:1'>4:1</option>
                                      <option value='custom'>Custom</option>
                                    </CFormSelect>
                                  </CCol>
                                  {(cell.moduleConfig?.aspectRatio || 'auto') === 'custom' ? (
                                    <CCol xs={6}>
                                      <CFormInput label='Custom ratio (vd 21:9)' value={cell.moduleConfig?.customAspectRatio || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, customAspectRatio: event.target.value } })} />
                                    </CCol>
                                  ) : null}
                                  <CCol xs={6}>
                                    <CFormInput label='Width' value={cell.moduleConfig?.width || '100%'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, width: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput label='Max width' value={cell.moduleConfig?.maxWidth || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, maxWidth: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput label='Border radius' value={cell.moduleConfig?.borderRadius || '0px'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, borderRadius: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={12}>
                                    <div className='d-flex flex-wrap gap-3'>
                                      <CFormCheck label='Show title' checked={cell.moduleConfig?.showTitle === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showTitle: event.target.checked } })} />
                                      <CFormCheck label='Show caption' checked={cell.moduleConfig?.showCaption === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showCaption: event.target.checked } })} />
                                      <CFormCheck label='Lazy loading' checked={cell.moduleConfig?.lazy !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, lazy: event.target.checked } })} />
                                    </div>
                                  </CCol>
                                </CRow>
                                <div className='border rounded mt-2 p-2 bg-light'>
                                  <div className='small fw-semibold mb-2'>Preview</div>
                                  <PageBuilderImageModuleRenderer content={getImageContentFromCell(cell)} config={cell.moduleConfig || {}} />
                                </div>
                              </>
                            ) : null}
                            {cell.moduleType === 'image-slider' ? (
                              <>
                                <CFormSelect className='mt-2' label='Nguồn Slider' value={cell.moduleConfig?.source || 'inline'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, source: event.target.value }, params: { ...cell.params, source: event.target.value } })}>
                                  <option value='inline'>Inline</option>
                                  <option value='shared'>Shared Slider</option>
                                </CFormSelect>
                                {cell.moduleConfig?.source === 'shared' ? (
                                  <>
                                    <CFormSelect
                                      className='mt-2'
                                      label='Shared Slider'
                                      value={cell.moduleConfig?.sharedCode || cell.params?.sharedCode || ''}
                                      onChange={(event) => setCell(rowIndex, cellIndex, {
                                        moduleConfig: { ...cell.moduleConfig, sharedCode: event.target.value },
                                        params: { ...cell.params, sharedCode: event.target.value },
                                      })}
                                      disabled={sharedLoading}
                                    >
                                      <option value=''>Chọn Shared Slider</option>
                                      {getSharedOptions('image-slider').map((item) => (
                                        <option key={item.id} value={item.code}>{item.name} ({item.code})</option>
                                      ))}
                                    </CFormSelect>
                                    <CButton
                                      size='sm'
                                      color='secondary'
                                      variant='outline'
                                      className='mt-2'
                                      onClick={() => openQuickSharedCreate({
                                        type: 'image-slider',
                                        rowIndex,
                                        cellIndex,
                                        moduleConfig: cell.moduleConfig,
                                        params: cell.params,
                                      })}
                                    >
                                      + Tạo Shared Slider
                                    </CButton>
                                  </>
                                ) : (
                                  <>
                                    <div className='d-flex justify-content-between align-items-center mt-2 mb-1'>
                                      <CFormLabel className='mb-0'>Slides inline</CFormLabel>
                                      <CButton size='sm' color='success' variant='outline' onClick={() => addSliderItem(rowIndex, cellIndex)}>+ Slide</CButton>
                                    </div>
                                    {getSliderItemsFromCell(cell).map((item, index) => (
                                      <div key={`slider-${index}`} className='border rounded p-2 mb-2'>
                                        <CRow className='g-2'>
                                          <CCol md={7}>
                                            <CFormInput label='Image URL (external)' value={item.imageUrl || ''} onChange={(event) => setSliderItem(rowIndex, cellIndex, index, { imageUrl: event.target.value, media: normalizeMediaReferenceInput(event.target.value) })} />
                                          </CCol>
                                          <CCol md={3} className='d-flex align-items-end'>
                                            <CButton size='sm' color='secondary' variant='outline' onClick={() => openFilePicker('slider-inline-item', rowIndex, cellIndex, index)}>Chọn file</CButton>
                                          </CCol>
                                          <CCol md={2} className='d-flex align-items-end'>
                                            <CButton size='sm' color='danger' variant='outline' onClick={() => removeSliderItem(rowIndex, cellIndex, index)}>Xóa</CButton>
                                          </CCol>
                                          <CCol md={4}>
                                            <CFormInput label='Tiêu đề' value={item.title || ''} onChange={(event) => setSliderItem(rowIndex, cellIndex, index, { title: event.target.value })} />
                                          </CCol>
                                          <CCol md={4}>
                                            <CFormInput label='Alt' value={item.alt || ''} onChange={(event) => setSliderItem(rowIndex, cellIndex, index, { alt: event.target.value })} />
                                          </CCol>
                                          <CCol md={4}>
                                            <CFormInput label='Caption' value={item.caption || ''} onChange={(event) => setSliderItem(rowIndex, cellIndex, index, { caption: event.target.value })} />
                                          </CCol>
                                          <CCol md={8}>
                                            <CFormInput label='Link' value={item.link || ''} onChange={(event) => setSliderItem(rowIndex, cellIndex, index, { link: event.target.value })} />
                                          </CCol>
                                          <CCol md={4} className='d-flex align-items-end'>
                                            <CFormCheck label='Mở tab mới' checked={item.openInNewTab === true} onChange={(event) => setSliderItem(rowIndex, cellIndex, index, { openInNewTab: event.target.checked })} />
                                          </CCol>
                                          {item?.media?.kind === 'file-asset' && item?.media?.isPublic === false ? (
                                            <CCol xs={12}>
                                              <CAlert color='warning' className='mb-0 py-2'>Slide này đang tham chiếu ảnh private.</CAlert>
                                            </CCol>
                                          ) : null}
                                          <CCol xs={12}>
                                            <img src={resolveMediaReferenceUrl(item?.media || item?.imageUrl || '')} alt={item?.alt || item?.title || `slide-${index + 1}`} style={{ width: 220, maxWidth: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 6 }} />
                                          </CCol>
                                        </CRow>
                                      </div>
                                    ))}
                                  </>
                                )}
                                <CRow className='g-2 mt-1'>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' label='Width' value={cell.moduleConfig?.width || '100%'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, width: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' label='Max width' value={cell.moduleConfig?.maxWidth || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, maxWidth: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormSelect className='mt-2' label='Align' value={cell.moduleConfig?.align || 'center'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, align: event.target.value } })}>
                                      <option value='left'>left</option>
                                      <option value='center'>center</option>
                                      <option value='right'>right</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormSelect className='mt-2' label='Aspect ratio' value={cell.moduleConfig?.aspectRatio || '3:1'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, aspectRatio: event.target.value } })}>
                                      <option value='auto'>Original / Auto</option>
                                      <option value='1:1'>1:1</option>
                                      <option value='4:3'>4:3</option>
                                      <option value='16:9'>16:9</option>
                                      <option value='3:1'>3:1</option>
                                      <option value='4:1'>4:1</option>
                                      <option value='custom'>Custom</option>
                                    </CFormSelect>
                                  </CCol>
                                  {(cell.moduleConfig?.aspectRatio || '3:1') === 'custom' ? (
                                    <CCol xs={6}>
                                      <CFormInput className='mt-2' label='Custom ratio' value={cell.moduleConfig?.customAspectRatio || ''} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, customAspectRatio: event.target.value } })} />
                                    </CCol>
                                  ) : null}
                                  <CCol xs={6}>
                                    <CFormSelect className='mt-2' label='Object fit' value={cell.moduleConfig?.objectFit || 'cover'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, objectFit: event.target.value } })}>
                                      <option value='cover'>cover</option>
                                      <option value='contain'>contain</option>
                                      <option value='fill'>fill</option>
                                      <option value='none'>none</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormSelect className='mt-2' label='Object position' value={cell.moduleConfig?.objectPosition || 'center'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, objectPosition: event.target.value } })}>
                                      <option value='center'>center</option>
                                      <option value='top'>top</option>
                                      <option value='bottom'>bottom</option>
                                      <option value='left'>left</option>
                                      <option value='right'>right</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' label='Border radius' value={cell.moduleConfig?.borderRadius || '0px'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, borderRadius: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' label='Interval (ms)' type='number' value={cell.moduleConfig?.interval || 4000} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, interval: Number(event.target.value) || 4000 } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormSelect className='mt-2' label='Transition' value={cell.moduleConfig?.transition || 'slide'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, transition: event.target.value } })}>
                                      <option value='slide'>Slide</option>
                                      <option value='fade'>Fade</option>
                                    </CFormSelect>
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' label='Overlay opacity (%)' type='number' min={0} max={100} value={cell.moduleConfig?.overlayOpacity ?? 0} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, overlayOpacity: Math.max(0, Math.min(100, Number(event.target.value) || 0)) } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' type='color' label='Title color' value={cell.moduleConfig?.titleColor || '#ffffff'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, titleColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' type='color' label='Arrow color' value={cell.moduleConfig?.arrowColor || '#ffffff'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, arrowColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' type='color' label='Dot color' value={cell.moduleConfig?.dotColor || '#ffffff'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, dotColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' type='number' min={16} max={48} label='Play/Pause button size (px)' value={cell.moduleConfig?.playPauseButtonSize ?? 24} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, playPauseButtonSize: Math.max(16, Math.min(48, Number(event.target.value) || 24)) } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' type='number' min={0} max={48} label='Play/Pause offset (px)' value={cell.moduleConfig?.playPauseButtonOffset ?? 12} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, playPauseButtonOffset: Math.max(0, Math.min(48, Number(event.target.value) || 12)) } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' type='color' label='Play/Pause active background' value={cell.moduleConfig?.playPausePlayingBgColor || '#dc2626'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, playPausePlayingBgColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' type='color' label='Play/Pause paused background' value={cell.moduleConfig?.playPausePausedBgColor || '#64748b'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, playPausePausedBgColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={6}>
                                    <CFormInput className='mt-2' type='color' label='Play/Pause icon color' value={cell.moduleConfig?.playPauseIconColor || '#ffffff'} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, playPauseIconColor: event.target.value } })} />
                                  </CCol>
                                  <CCol xs={12}>
                                    <div className='d-flex flex-wrap gap-3 mt-2'>
                                      <CFormCheck label='Autoplay' checked={cell.moduleConfig?.autoplay !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, autoplay: event.target.checked } })} />
                                      <CFormCheck label='Loop' checked={cell.moduleConfig?.loop !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, loop: event.target.checked } })} />
                                      <CFormCheck label='Pause on hover' checked={cell.moduleConfig?.pauseOnHover !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, pauseOnHover: event.target.checked } })} />
                                      <CFormCheck label='Pause on focus' checked={cell.moduleConfig?.pauseOnFocus !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, pauseOnFocus: event.target.checked } })} />
                                      <CFormCheck
                                        label='Show Play/Pause overlay button'
                                        checked={cell.moduleConfig?.autoplay !== false ? true : cell.moduleConfig?.showPlayPauseButton !== false}
                                        disabled={cell.moduleConfig?.autoplay !== false}
                                        onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showPlayPauseButton: event.target.checked } })}
                                      />
                                      <CFormCheck label='Arrows' checked={cell.moduleConfig?.showArrows !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showArrows: event.target.checked } })} />
                                      <CFormCheck label='Dots' checked={cell.moduleConfig?.showDots !== false} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showDots: event.target.checked } })} />
                                      <CFormCheck label='Show title' checked={cell.moduleConfig?.showTitle === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showTitle: event.target.checked } })} />
                                      <CFormCheck label='Show caption' checked={cell.moduleConfig?.showCaption === true} onChange={(event) => setCell(rowIndex, cellIndex, { moduleConfig: { ...cell.moduleConfig, showCaption: event.target.checked } })} />
                                    </div>
                                    {cell.moduleConfig?.autoplay !== false ? (
                                      <div className='small text-muted mt-2'>
                                        Khi bật autoplay, nút Play/Pause luôn hiển thị để đảm bảo khả năng tạm dừng truy cập được.
                                      </div>
                                    ) : null}
                                  </CCol>
                                </CRow>
                                <div className='border rounded mt-2 p-2 bg-light'>
                                  <div className='small fw-semibold mb-2'>Preview</div>
                                  <PageBuilderImageSliderModuleRenderer
                                    items={cell.moduleConfig?.source === 'shared'
                                      ? (getSharedOptions('image-slider').find((item) => item.code === (cell.moduleConfig?.sharedCode || cell.params?.sharedCode || ''))?.content?.items || [])
                                      : getSliderItemsFromCell(cell)}
                                    config={cell.moduleConfig || {}}
                                  />
                                </div>
                              </>
                            ) : null}
                              </>
                            ) : null}
                            {(cell.cellType || (Array.isArray(cell.rows) && cell.rows.length > 0 ? 'layout' : 'module')) === 'module' ? (
                              <CFormTextarea
                                className='mt-2'
                                rows={4}
                                label='Actions JSON'
                                value={JSON.stringify(Array.isArray(cell.actions) ? cell.actions : [], null, 2)}
                                onChange={(event) => {
                                  try {
                                    const actions = JSON.parse(event.target.value)
                                    if (Array.isArray(actions)) setCell(rowIndex, cellIndex, { actions })
                                  } catch {
                                    // Keep the current valid actions until the JSON is complete.
                                  }
                                }}
                              />
                            ) : null}
                            <CFormInput
                              className='mt-2'
                              label='Desktop span (1-12)'
                              type='number'
                              min={1}
                              max={12}
                              value={cell.responsive?.desktopSpan || 12}
                              onChange={(event) => setCell(rowIndex, cellIndex, { responsive: { ...(cell.responsive || {}), desktopSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })}
                            />
                            <CFormInput
                              className='mt-2'
                              label='Tablet span (1-12)'
                              type='number'
                              min={1}
                              max={12}
                              value={cell.responsive?.tabletSpan || 12}
                              onChange={(event) => setCell(rowIndex, cellIndex, { responsive: { ...(cell.responsive || {}), tabletSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })}
                            />
                            <CFormInput
                              className='mt-2'
                              label='Mobile span (1-12)'
                              type='number'
                              min={1}
                              max={12}
                              value={cell.responsive?.mobileSpan || 12}
                              onChange={(event) => setCell(rowIndex, cellIndex, { responsive: { ...(cell.responsive || {}), mobileSpan: Math.max(1, Math.min(12, Number(event.target.value) || 12)) } })}
                            />
                            <CFormInput className='mt-2' label='Padding' value={cell.style?.padding || ''} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, padding: event.target.value } })} />
                            <CFormInput className='mt-2' label='Background' value={cell.style?.backgroundColor || ''} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, backgroundColor: event.target.value } })} />
                            <CFormInput className='mt-2' label='Border width' value={cell.style?.borderWidth || ''} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, borderWidth: event.target.value } })} />
                            <CFormInput className='mt-2' label='Border style' value={cell.style?.borderStyle || ''} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, borderStyle: event.target.value } })} />
                            <CFormInput className='mt-2' label='Border color' value={cell.style?.borderColor || ''} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, borderColor: event.target.value } })} />
                            <CFormInput className='mt-2' label='Border radius' value={cell.style?.borderRadius || ''} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, borderRadius: event.target.value } })} />
                            <CFormSelect className='mt-2' label='Shadow preset' value={cell.style?.shadowPreset || 'none'} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, shadowPreset: event.target.value } })}>
                              <option value='none'>None</option>
                              <option value='small'>Small</option>
                              <option value='medium'>Medium</option>
                              <option value='large'>Large</option>
                            </CFormSelect>
                            <CFormInput className='mt-2' label='Min height' value={cell.style?.minHeight || ''} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, minHeight: event.target.value } })} />
                            <CFormSelect className='mt-2' label='Horizontal align' value={cell.style?.contentAlign || 'stretch'} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, contentAlign: event.target.value } })}>
                              <option value='stretch'>Stretch</option>
                              <option value='left'>Left</option>
                              <option value='center'>Center</option>
                              <option value='right'>Right</option>
                            </CFormSelect>
                            <CFormSelect className='mt-2' label='Vertical align' value={cell.style?.contentVerticalAlign || 'stretch'} onChange={(event) => setCell(rowIndex, cellIndex, { style: { ...cell.style, contentVerticalAlign: event.target.value } })}>
                              <option value='stretch'>Stretch</option>
                              <option value='top'>Top</option>
                              <option value='center'>Center</option>
                              <option value='bottom'>Bottom</option>
                            </CFormSelect>
                            <div className='d-flex gap-1 mt-2 flex-wrap'>
                              <CButton size='sm' color='secondary' variant='outline' disabled={cellIndex === 0} onClick={() => moveCell(rowIndex, cellIndex, -1)}>←</CButton>
                              <CButton size='sm' color='secondary' variant='outline' disabled={cellIndex === row.cells.length - 1} onClick={() => moveCell(rowIndex, cellIndex, 1)}>→</CButton>
                              <CButton size='sm' color='danger' variant='outline' onClick={() => removeCell(rowIndex, cellIndex)}>Xóa</CButton>
                              <CButton size='sm' color='success' variant='outline' onClick={() => addCell(rowIndex)}>+ Cột</CButton>
                            </div>
                          </div>
                        </CCol>
                      ))}
                      {(row.cells || []).length === 0 ? <CCol xs={12}><CButton size='sm' color='success' onClick={() => addCell(rowIndex)}>+ Thêm cột</CButton></CCol> : null}
                    </CRow>
                  </div>
                ))}
              </CCol>
            )}
          </CRow>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' onClick={closeModal} disabled={saving}>Đóng</CButton>
          <CButton color='primary' onClick={save} disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu Page'}</CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={showQuickSharedModal} backdrop='static' onClose={() => (quickSharedSaving ? null : setShowQuickSharedModal(false))}>
        <CModalHeader><CModalTitle>Tạo nhanh Shared Content</CModalTitle></CModalHeader>
        <CModalBody>
          <CRow className='g-3'>
            <CCol xs={12}>
              <CFormLabel>Loại nội dung</CFormLabel>
              <CFormSelect value={quickSharedForm.type} disabled>
                <option value={quickSharedForm.type}>{quickSharedForm.type}</option>
              </CFormSelect>
            </CCol>
            <CCol xs={12}>
              <CFormLabel>Tên</CFormLabel>
              <CFormInput value={quickSharedForm.name} onChange={(event) => setQuickSharedForm((current) => ({ ...current, name: event.target.value }))} />
            </CCol>
            <CCol xs={12}>
              <CFormLabel>Code (optional)</CFormLabel>
              <CFormInput value={quickSharedForm.code} onChange={(event) => setQuickSharedForm((current) => ({ ...current, code: event.target.value }))} />
            </CCol>
          </CRow>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setShowQuickSharedModal(false)} disabled={quickSharedSaving}>Đóng</CButton>
          <CButton color='primary' onClick={saveQuickShared} disabled={quickSharedSaving}>{quickSharedSaving ? 'Đang lưu...' : 'Tạo'}</CButton>
        </CModalFooter>
      </CModal>

      <FileAssetPickerModal
        visible={showFilePicker}
        onClose={() => setShowFilePicker(false)}
        onSelect={handleSelectFile}
        title='Chọn ảnh từ Tenant Storage'
        acceptedKind='image'
        moduleKey='page-builder'
        uploadModuleKey='page-builder'
        featureKey='page-builder.manage'
        entityType='page-builder'
      />
    </CRow>
  )
}
