import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createServer } from 'vite'

function createMockApi(initialControlStatus = 'PAUSED', initialForceDisabled = false) {
  const state = {
    controlStatus: initialControlStatus,
    forceDisabled: initialForceDisabled,
    runtimeHealth: initialControlStatus === 'RUNNING' ? 'Running' : 'Disabled',
    revision: 3,
    pauseCalls: 0,
    resumeCalls: 0,
    failingAction: null,
    pauseDeferred: null,
  }

  const api = {
    getApiMessage(error, fallback) {
      return error?.message || fallback
    },
    async listStorageResourceGroups() {
      return {
        groups: [{
          id: 1,
          name: 'Default',
          providerUploadBandwidthBps: 1600000,
          providerDownloadBandwidthBps: 1600000,
          configuredUploadLimitBps: 50000,
          configuredDownloadLimitBps: 150000,
          uploadConcurrency: 1,
          downloadConcurrency: 3,
          aggregateConcurrency: 4,
          requestRatePerSecond: 5,
          adaptiveEnabled: true,
          minimumAdaptiveUploadBps: 25000,
          minimumAdaptiveDownloadBps: 25000,
          adaptiveDecreaseFactor: 0.5,
          adaptiveIncreaseStepBps: 25000,
          initialCircuitCooldownSeconds: 60,
          maximumCircuitCooldownSeconds: 900,
          syncWorkerEnabled: state.controlStatus === 'RUNNING',
          revision: state.revision,
        }],
      }
    },
    async getPlatformSystemInfo() {
      return {
        storage: {
          runtimeSource: { source: 'RUNTIME', revision: state.revision },
          config: {
            s3UploadBytesPerSecond: 50000,
            s3DownloadBytesPerSecond: 150000,
            s3AggregateBytesPerSecond: 200000,
          },
          health: {
            cooldownSeconds: 60,
            maxCooldownSeconds: 900,
            upstreamFailure: { consecutivePutThrottlingCount: 0, lastError: null, lastSuccessfulPutAt: null },
          },
          bandwidth: { groups: [], activeUploadStreams: 0, activeDownloadStreams: 0 },
          syncWorker: {
            status: state.controlStatus === 'RUNNING' ? 'Running' : 'Paused',
            controlStatus: state.controlStatus,
            runtimeHealth: state.runtimeHealth,
            forceDisabled: state.forceDisabled,
          },
        },
      }
    },
    async listStorageSyncJobs() {
      return { jobs: [] }
    },
    async listStorageResourceGroupAudits() {
      return {
        audits: [{
          id: 1,
          actorUserId: 99,
          actor: { fullName: 'Platform Admin' },
          revisionBefore: state.revision - 1,
          revisionAfter: state.revision,
          before: { sync_worker_enabled: state.controlStatus !== 'RUNNING' },
          after: { sync_worker_enabled: state.controlStatus === 'RUNNING' },
          createdAt: new Date().toISOString(),
        }],
      }
    },
    async updateStorageResourceGroup() {
      return { ok: true }
    },
    async pauseStorageSyncWorker() {
      state.pauseCalls += 1
      if (state.failingAction === 'pause') throw new Error('pause failed')
      if (state.pauseDeferred) await state.pauseDeferred.promise
      state.controlStatus = 'PAUSED'
      state.runtimeHealth = 'Disabled'
      state.revision += 1
      return { ok: true }
    },
    async resumeStorageSyncWorker() {
      state.resumeCalls += 1
      if (state.failingAction === 'resume') throw new Error('resume failed')
      state.controlStatus = 'RUNNING'
      state.runtimeHealth = 'Running'
      state.revision += 1
      return { ok: true }
    },
  }

  return { api, state }
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost:5173/' })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  globalThis.HTMLElement = dom.window.HTMLElement
  globalThis.MouseEvent = dom.window.MouseEvent
  return dom
}

function findButtonByLabel(label) {
  return Array.from(document.querySelectorAll('button')).find((button) => String(button.textContent || '').includes(label))
}

async function waitFor(condition, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (condition()) return
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('waitFor timeout')
}

async function withPage(callback) {
  setupDom()
  const vite = await createServer({
    root: new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'),
    logLevel: 'silent',
    server: { middlewareMode: true },
  })
  let root = null
  try {
    const { default: PlatformStorageOperationsPage } = await vite.ssrLoadModule('/src/platform/pages/PlatformStorageOperationsPage.jsx')
    root = createRoot(document.getElementById('root'))
    await callback({ PlatformStorageOperationsPage, root })
  } finally {
    if (root) {
      await act(async () => {
        root.unmount()
      })
    }
    await vite.close()
  }
}

test('storage operations worker control buttons call correct APIs and refresh UI', async () => {
  const { api, state } = createMockApi('PAUSED', false)
  await withPage(async ({ PlatformStorageOperationsPage, root }) => {
    await act(async () => {
      root.render(React.createElement(PlatformStorageOperationsPage, { api }))
    })
    await waitFor(() => Boolean(findButtonByLabel('Tiếp tục đồng bộ')))

    await act(async () => {
      findButtonByLabel('Tiếp tục đồng bộ').dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    await waitFor(() => state.resumeCalls === 1)
    await waitFor(() => String(document.body.textContent || '').includes('Đã gửi lệnh tiếp tục đồng bộ thành công.'))
    assert.equal(String(document.body.textContent || '').includes('RUNNING'), true)

    await act(async () => {
      findButtonByLabel('Tạm dừng đồng bộ').dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    await waitFor(() => state.pauseCalls === 1)
    await waitFor(() => String(document.body.textContent || '').includes('Đã gửi lệnh tạm dừng đồng bộ thành công.'))
    assert.equal(String(document.body.textContent || '').includes('PAUSED'), true)
  })
})

test('storage operations worker control avoids duplicate pause requests', async () => {
  const { api, state } = createMockApi('RUNNING', false)
  const deferred = {}
  deferred.promise = new Promise((resolve) => { deferred.resolve = resolve })
  state.pauseDeferred = deferred

  await withPage(async ({ PlatformStorageOperationsPage, root }) => {
    await act(async () => {
      root.render(React.createElement(PlatformStorageOperationsPage, { api }))
    })
    await waitFor(() => Boolean(findButtonByLabel('Tạm dừng đồng bộ')))

    await act(async () => {
      const pauseButton = findButtonByLabel('Tạm dừng đồng bộ')
      pauseButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      pauseButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    await waitFor(() => state.pauseCalls === 1)
    deferred.resolve()
  })
})

test('storage operations worker control shows API error and blocks resume when force-disabled', async () => {
  const failing = createMockApi('PAUSED', false)
  failing.state.failingAction = 'resume'

  await withPage(async ({ PlatformStorageOperationsPage, root }) => {
    await act(async () => {
      root.render(React.createElement(PlatformStorageOperationsPage, { api: failing.api }))
    })
    await waitFor(() => Boolean(findButtonByLabel('Tiếp tục đồng bộ')))

    await act(async () => {
      findButtonByLabel('Tiếp tục đồng bộ').dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    await waitFor(() => failing.state.resumeCalls === 1)
    await waitFor(() => String(document.body.textContent || '').includes('resume failed'))

    const forced = createMockApi('PAUSED', true)
    await act(async () => {
      root.render(React.createElement(PlatformStorageOperationsPage, { api: forced.api }))
    })
    await waitFor(() => String(document.body.textContent || '').includes('STORAGE_SYNC_WORKER_FORCE_DISABLED'))
    assert.equal(forced.state.resumeCalls, 0)
    assert.equal(String(document.body.textContent || '').includes('Worker bị cưỡng chế vô hiệu hóa ở cấp triển khai'), true)
  })
})
