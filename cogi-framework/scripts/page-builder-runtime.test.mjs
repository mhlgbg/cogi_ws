import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildModuleInitialState,
  mergeInstanceSearchParams,
  normalizeModuleInstanceState,
  resolveInstanceParams,
  normalizePageLayoutForEditor,
  normalizeBuilderListPayload,
} from '../src/modules/page-builder/pageBuilderRuntimeState.js'
import {
  PUBLIC_PAGE_RESOLUTION_STATE,
  resolveUnifiedPublicRoute,
} from '../src/modules/page-builder/publicPageResolverState.js'
import {
  resolveCustomHtmlInlineContent,
  resolveCustomHtmlSharedCode,
  resolveCustomHtmlSharedContent,
  resolveCustomHtmlSource,
} from '../src/modules/page-builder/customHtmlResolver.js'

test('two category instances keep independent namespaced query state', () => {
  let search = new URLSearchParams()
  search = mergeInstanceSearchParams(search, 'm101', { q: 'nam-hoc', page: 1 })
  search = mergeInstanceSearchParams(search, 'm102', { q: 'hoi-thao', page: 2 })

  assert.equal(search.get('m101_q'), 'nam-hoc')
  assert.equal(search.get('m102_q'), 'hoi-thao')
  assert.equal(search.get('m102_page'), '2')
  assert.equal(search.has('m101_page'), false)

  const m101 = resolveInstanceParams(
    { q: '', page: 1, pageSize: 10, categorySlug: 'tuyen-sinh' },
    { categorySlug: 'tuyen-sinh' },
    {
      q: { source: 'query', key: 'q' },
      page: { source: 'query', key: 'page' },
    },
    'm101',
    {},
    search,
  )
  const m102 = resolveInstanceParams(
    { q: '', page: 1, pageSize: 10, categorySlug: 'hoat-dong' },
    { categorySlug: 'hoat-dong' },
    {
      q: { source: 'query', key: 'q' },
      page: { source: 'query', key: 'page' },
    },
    'm102',
    {},
    search,
  )

  assert.equal(m101.q, 'nam-hoc')
  assert.equal(m101.page, 1)
  assert.equal(m101.categorySlug, 'tuyen-sinh')
  assert.equal(m102.q, 'hoi-thao')
  assert.equal(m102.page, 2)
  assert.equal(m102.categorySlug, 'hoat-dong')
})

test('article list initialization separates module config from runtime params', () => {
  const definition = {
    configSchema: {
      displayMode: { default: 'list' },
      pageSize: { default: 10 },
      showSearch: { default: true },
    },
    parameterSchema: {
      categorySlug: { type: 'slug' },
      q: { type: 'string', default: '', allowedSources: ['instanceQuery'] },
      page: { type: 'integer', default: 1, allowedSources: ['instanceQuery'] },
    },
    defaultConfig: {
      displayMode: 'list',
      pageSize: 10,
      showSearch: true,
    },
    defaultParams: {
      categorySlug: '',
    },
  }

  const initial = buildModuleInitialState(definition)
  assert.equal(initial.moduleConfig.displayMode, 'list')
  assert.equal(initial.params.displayMode, undefined)
  assert.equal(initial.params.pageSize, undefined)
  assert.equal(initial.params.showSearch, undefined)
  assert.deepEqual(initial.params, { q: '', page: 1, categorySlug: '' })
  assert.deepEqual(initial.bindings, {
    q: { source: 'instanceQuery', key: 'q' },
    page: { source: 'instanceQuery', key: 'page' },
  })
})

test('legacy contaminated params migrate into config without losing runtime values', () => {
  const definition = {
    configSchema: {
      displayMode: { default: 'list' },
      pageSize: { default: 10 },
      showSearch: { default: true },
    },
    parameterSchema: {
      categorySlug: { type: 'slug' },
      q: { type: 'string', default: '' },
      page: { type: 'integer', default: 1 },
    },
    defaultParams: { categorySlug: '' },
  }
  const normalized = normalizeModuleInstanceState(definition, {
    moduleConfig: {},
    params: {
      displayMode: 'featured',
      pageSize: 20,
      showSearch: false,
      categorySlug: 'tin-dao-tao',
      q: 'huy hieu',
      page: 2,
    },
  })

  assert.equal(normalized.moduleConfig.displayMode, 'featured')
  assert.equal(normalized.moduleConfig.pageSize, 20)
  assert.equal(normalized.moduleConfig.showSearch, false)
  assert.deepEqual(normalized.params, {
    categorySlug: 'tin-dao-tao',
    q: 'huy hieu',
    page: 2,
  })
})

test('fixed binding wins over query and invalid page resets to fallback', () => {
  const search = new URLSearchParams('m101_categorySlug=thu-sinh&m101_page=abc')
  const resolved = resolveInstanceParams(
    { categorySlug: 'tuyen-sinh', page: 1, pageSize: 10 },
    { categorySlug: 'tuyen-sinh' },
    {
      categorySlug: { source: 'fixed', value: 'hoat-dong' },
      page: { source: 'query', key: 'page' },
    },
    'm101',
    {},
    search,
  )
  assert.equal(resolved.categorySlug, 'hoat-dong')
  assert.equal(resolved.page, 1)
})

test('page and instance query bindings resolve from separate namespaces', () => {
  const search = new URLSearchParams('categorySlug=doi-song&m101_page=3')
  const pageBound = resolveInstanceParams(
    { categorySlug: '', page: 1 },
    {},
    {
      categorySlug: { source: 'pageQuery', key: 'categorySlug' },
      page: { source: 'instanceQuery', key: 'page' },
    },
    'm101',
    {},
    search,
  )
  assert.equal(pageBound.categorySlug, 'doi-song')
  assert.equal(pageBound.page, 3)
})

test('q update removes only instance page and preserves other instance query', () => {
  const current = new URLSearchParams('m101_q=old&m101_page=3&m102_q=hoi-thao&m102_page=2')
  const next = mergeInstanceSearchParams(current, 'm101', { q: 'new', page: 1 })
  assert.equal(next.get('m101_q'), 'new')
  assert.equal(next.has('m101_page'), false)
  assert.equal(next.get('m102_q'), 'hoi-thao')
  assert.equal(next.get('m102_page'), '2')
})

test('action merge updates target instance and resets target page atomically', () => {
  const current = new URLSearchParams('m101_q=tuyen-sinh&m101_page=3&m102_q=old&m102_page=4')
  let next = mergeInstanceSearchParams(current, 'm102', { categorySlug: 'dao-tao', page: 1 })
  assert.equal(next.get('m102_categorySlug'), 'dao-tao')
  assert.equal(next.has('m102_page'), false)
  assert.equal(next.get('m101_q'), 'tuyen-sinh')
  assert.equal(next.get('m101_page'), '3')
})

test('page layout normalization preserves moduleConfig and actions for editing', async () => {
  const layout = normalizePageLayoutForEditor({
    rows: [{
      id: 'row-1',
      cells: [{
        id: 'cell-1',
        instanceId: 'm-1',
        moduleType: 'custom-html',
        moduleConfig: { source: 'inline' },
        actions: [{ event: 'test', kind: 'NAVIGATE' }],
        params: { html: 'Header' },
      }],
    }],
  })
  assert.equal(layout.rows[0].cells[0].moduleConfig.source, 'inline')
  assert.equal(layout.rows[0].cells[0].actions.length, 1)
  assert.equal(layout.rows[0].cells[0].params.html, 'Header')
})

test('builder list accepts both direct array and wrapped data response', () => {
  assert.deepEqual(normalizeBuilderListPayload([{ id: 1 }]), [{ id: 1 }])
  assert.deepEqual(normalizeBuilderListPayload({ data: [{ id: 2 }], meta: {} }), [{ id: 2 }])
  assert.deepEqual(normalizeBuilderListPayload({}), [])
})

test('layout normalization fills page/row/cell layout defaults', () => {
  const layout = normalizePageLayoutForEditor({
    pageStyle: { defaultContentMaxWidth: '1280px' },
    rows: [{ id: 'r1', cells: [{ id: 'c1', moduleType: 'custom-html' }] }],
  })
  assert.equal(layout.pageStyle.defaultContentMaxWidth, '1280px')
  assert.equal(layout.rows[0].responsive.widthMode, 'full')
  assert.equal(layout.rows[0].responsive.contentWidthMode, 'inherit-page')
  assert.equal(layout.rows[0].cells[0].responsive.desktopSpan, 12)
  assert.equal(layout.rows[0].cells[0].responsive.tabletSpan, 12)
  assert.equal(layout.rows[0].cells[0].responsive.mobileSpan, 12)
})

test('layout normalization keeps nested layout tree and infers cellType', () => {
  const layout = normalizePageLayoutForEditor({
    rows: [{
      id: 'r1',
      cells: [{
        id: 'c1',
        rows: [{
          id: 'r2',
          cells: [{ id: 'c2', moduleType: 'custom-html', params: { html: 'Nested' } }],
        }],
      }],
    }],
  })
  assert.equal(layout.rows[0].cells[0].cellType, 'layout')
  assert.equal(layout.rows[0].cells[0].rows.length, 1)
  assert.equal(layout.rows[0].cells[0].rows[0].cells[0].cellType, 'module')
  assert.equal(layout.rows[0].cells[0].rows[0].cells[0].moduleType, 'custom-html')
})

test('public resolver returns page builder when found and skips legacy query', async () => {
  let legacyCallCount = 0
  const result = await resolveUnifiedPublicRoute({
    slug: 'trang-chu',
    loadPageBuilderBySlug: async () => ({ id: 11, slug: 'trang-chu' }),
    loadLegacyPublicPageBySlug: async () => {
      legacyCallCount += 1
      return { data: [{ id: 22, slug: 'trang-chu' }] }
    },
  })

  assert.equal(result.state, PUBLIC_PAGE_RESOLUTION_STATE.PAGE_BUILDER_FOUND)
  assert.equal(result.pageBuilderPage?.id, 11)
  assert.equal(legacyCallCount, 0)
})

test('public resolver falls back to legacy only when page builder is not found', async () => {
  const result = await resolveUnifiedPublicRoute({
    slug: 'gioi-thieu',
    loadPageBuilderBySlug: async () => {
      const error = new Error('not found')
      error.response = { status: 404 }
      throw error
    },
    loadLegacyPublicPageBySlug: async () => ({ data: [{ id: 33, slug: 'gioi-thieu' }] }),
  })

  assert.equal(result.state, PUBLIC_PAGE_RESOLUTION_STATE.LEGACY_PUBLIC_PAGE_FOUND)
  assert.equal(result.legacyPublicPage?.id, 33)
})

test('public resolver does not fallback to legacy on page builder server error', async () => {
  let legacyCallCount = 0
  const result = await resolveUnifiedPublicRoute({
    slug: 'trang-chu',
    loadPageBuilderBySlug: async () => {
      const error = new Error('server error')
      error.response = { status: 500, data: { error: { message: 'Builder API failed' } } }
      throw error
    },
    loadLegacyPublicPageBySlug: async () => {
      legacyCallCount += 1
      return { data: [{ id: 77, slug: 'trang-chu' }] }
    },
  })

  assert.equal(result.state, PUBLIC_PAGE_RESOLUTION_STATE.ERROR)
  assert.equal(result.errorMessage, 'Builder API failed')
  assert.equal(legacyCallCount, 0)
})

test('public resolver returns not found when both sources are absent', async () => {
  const result = await resolveUnifiedPublicRoute({
    slug: 'khong-ton-tai',
    loadPageBuilderBySlug: async () => {
      const error = new Error('not found')
      error.response = { status: 404 }
      throw error
    },
    loadLegacyPublicPageBySlug: async () => {
      const error = new Error('not found')
      error.response = { status: 404 }
      throw error
    },
  })

  assert.equal(result.state, PUBLIC_PAGE_RESOLUTION_STATE.NOT_FOUND)
})

test('custom html resolver prioritizes config source and shared code', () => {
  const config = { source: 'shared', sharedCode: 'header' }
  const params = { source: 'inline', html: '<p>inline</p>' }
  assert.equal(resolveCustomHtmlSource(config, params), 'shared')
  assert.equal(resolveCustomHtmlSharedCode(config, params), 'header')
})

test('custom html resolver keeps inline and shared data independent', () => {
  const config = { source: 'shared', html: '<p>inline-config</p>' }
  const params = { html: '<p>inline-params</p>', sharedCode: 'header' }
  assert.equal(resolveCustomHtmlInlineContent(config, params), '<p>inline-config</p>')
  assert.equal(resolveCustomHtmlSharedCode(config, params), 'header')
})

test('custom html shared payload supports both html and content.html shapes', () => {
  assert.equal(resolveCustomHtmlSharedContent({ html: '<h1>Header</h1>' }), '<h1>Header</h1>')
  assert.equal(resolveCustomHtmlSharedContent({ content: { html: '<h2>From content</h2>' } }), '<h2>From content</h2>')
  assert.equal(resolveCustomHtmlSharedContent({ content: { body: '<div>Body</div>' } }), '<div>Body</div>')
})
