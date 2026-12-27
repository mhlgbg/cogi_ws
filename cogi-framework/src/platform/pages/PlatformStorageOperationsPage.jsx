import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CAlert, CButton, CCard, CCardBody, CCardHeader, CFormInput, CFormLabel, CFormSwitch, CSpinner, CTable, CTableBody, CTableDataCell, CTableHead, CTableHeaderCell, CTableRow } from '@coreui/react'
import { getApiMessage, getPlatformSystemInfo, listStorageResourceGroupAudits, listStorageResourceGroups, listStorageSyncJobs, pauseStorageSyncWorker, resumeStorageSyncWorker, updateStorageResourceGroup } from '../services/platformApi'

const BYTES_PER_KB = 1000
const BYTES_PER_MBPS = 125000
const VN_TIMEZONE = 'Asia/Ho_Chi_Minh'

function text(value, fallback = '-') {
  const normalized = String(value ?? '').trim()
  return normalized || fallback
}

function toInteger(value, fallback = 0) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback
}

function toNumber(value, fallback = 0) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function bytesToKbps(bytesPerSecond) {
  return Number(bytesPerSecond || 0) / BYTES_PER_KB
}

function kbpsToBytes(kbps) {
  return Math.max(1, Math.round(Number(kbps || 0) * BYTES_PER_KB))
}

function bytesToMbps(bytesPerSecond) {
  return Number(bytesPerSecond || 0) / BYTES_PER_MBPS
}

function mbpsToBytes(mbps) {
  return Math.max(1, Math.round(Number(mbps || 0) * BYTES_PER_MBPS))
}

function formatKbps(bytesPerSecond) {
  if (!Number.isFinite(Number(bytesPerSecond))) return '-'
  return `${bytesToKbps(bytesPerSecond).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} KB/s`
}

function formatMbps(bytesPerSecond) {
  if (!Number.isFinite(Number(bytesPerSecond))) return '-'
  return `${bytesToMbps(bytesPerSecond).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} Mbps`
}

function formatPercent(limitBytesPerSecond, providerBytesPerSecond) {
  const limit = Number(limitBytesPerSecond || 0)
  const provider = Number(providerBytesPerSecond || 0)
  if (limit <= 0 || provider <= 0) return '-'
  return `${((limit / provider) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`
}

function formatDateTimeVn(value) {
  const parsed = value ? new Date(value) : null
  if (!parsed || Number.isNaN(parsed.getTime())) return '-'
  return parsed.toLocaleString('vi-VN', {
    timeZone: VN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function formatFileSize(bytes) {
  const size = Number(bytes || 0)
  if (!Number.isFinite(size) || size <= 0) return '0 KB'
  const units = ['KB', 'MB', 'GB']
  let value = size / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toLocaleString('vi-VN', { maximumFractionDigits: digits })} ${units[unitIndex]}`
}

function readConfigValue(record, snakeKey, camelKey, fallback = null) {
  if (!record || typeof record !== 'object') return fallback
  if (Object.prototype.hasOwnProperty.call(record, snakeKey)) return record[snakeKey]
  if (Object.prototype.hasOwnProperty.call(record, camelKey)) return record[camelKey]
  return fallback
}

function defaultForm() {
  return {
    name: '',
    providerUploadMbps: 1.6,
    providerDownloadMbps: 1.6,
    configuredUploadLimitKbps: 100,
    configuredDownloadLimitKbps: 150,
    uploadConcurrency: 1,
    downloadConcurrency: 3,
    aggregateConcurrency: 4,
    requestRatePerSecond: 5,
    adaptiveEnabled: true,
    minimumAdaptiveUploadKbps: 25,
    minimumAdaptiveDownloadKbps: 25,
    adaptiveDecreaseFactor: 0.5,
    adaptiveIncreaseStepKbps: 25,
    initialCircuitCooldownSeconds: 60,
    maximumCircuitCooldownSeconds: 900,
  }
}

function buildAuditChangeRows(audit) {
  const before = audit?.before || {}
  const after = audit?.after || {}
  const fields = [
    { snake: 'provider_upload_bandwidth_bps', camel: 'providerUploadBandwidthBps', label: 'Băng thông provider upload' },
    { snake: 'provider_download_bandwidth_bps', camel: 'providerDownloadBandwidthBps', label: 'Băng thông provider download' },
    { snake: 'configured_upload_limit_bps', camel: 'configuredUploadLimitBps', label: 'Giới hạn upload COGI' },
    { snake: 'configured_download_limit_bps', camel: 'configuredDownloadLimitBps', label: 'Giới hạn download COGI' },
    { snake: 'request_rate_per_second', camel: 'requestRatePerSecond', label: 'Giới hạn request' },
    { snake: 'minimum_adaptive_upload_bps', camel: 'minimumAdaptiveUploadBps', label: 'Adaptive upload tối thiểu' },
    { snake: 'minimum_adaptive_download_bps', camel: 'minimumAdaptiveDownloadBps', label: 'Adaptive download tối thiểu' },
    { snake: 'adaptive_increase_step_bps', camel: 'adaptiveIncreaseStepBps', label: 'Adaptive tăng mỗi lần' },
    { snake: 'adaptive_decrease_factor', camel: 'adaptiveDecreaseFactor', label: 'Adaptive giảm hệ số' },
    { snake: 'initial_circuit_cooldown_seconds', camel: 'initialCircuitCooldownSeconds', label: 'Circuit cooldown ban đầu' },
    { snake: 'maximum_circuit_cooldown_seconds', camel: 'maximumCircuitCooldownSeconds', label: 'Circuit cooldown tối đa' },
    { snake: 'sync_worker_enabled', camel: 'syncWorkerEnabled', label: 'Bật đồng bộ worker' },
  ]

  const changes = []
  for (const field of fields) {
    const beforeValue = readConfigValue(before, field.snake, field.camel, null)
    const afterValue = readConfigValue(after, field.snake, field.camel, null)
    if (JSON.stringify(beforeValue) === JSON.stringify(afterValue)) continue
    changes.push({
      key: field.snake,
      label: field.label,
      before: beforeValue,
      after: afterValue,
    })
  }
  return changes
}

const defaultApi = {
  getApiMessage,
  getPlatformSystemInfo,
  listStorageResourceGroupAudits,
  listStorageResourceGroups,
  listStorageSyncJobs,
  pauseStorageSyncWorker,
  resumeStorageSyncWorker,
  updateStorageResourceGroup,
}

export default function PlatformStorageOperationsPage({ api = defaultApi }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [switchingWorkerState, setSwitchingWorkerState] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [resourceGroup, setResourceGroup] = useState(null)
  const [runtime, setRuntime] = useState(null)
  const [syncJobs, setSyncJobs] = useState([])
  const [audits, setAudits] = useState([])
  const [form, setForm] = useState(defaultForm)
  const [throughput, setThroughput] = useState({
    uploadBytesPerSecond: null,
    downloadBytesPerSecond: null,
    initialized: false,
  })
  const pollingRef = useRef(null)
  const workerActionInFlightRef = useRef(false)
  const throughputRef = useRef({
    measuredAtMs: 0,
    uploadedBytes: 0,
    downloadedBytes: 0,
  })

  const hydrateForm = useCallback((group) => {
    if (!group) return
    setForm({
      name: text(group.name, ''),
      providerUploadMbps: bytesToMbps(toNumber(group.providerUploadBandwidthBps, 1600000)),
      providerDownloadMbps: bytesToMbps(toNumber(group.providerDownloadBandwidthBps, 1600000)),
      configuredUploadLimitKbps: bytesToKbps(toNumber(group.configuredUploadLimitBps, 100000)),
      configuredDownloadLimitKbps: bytesToKbps(toNumber(group.configuredDownloadLimitBps, 150000)),
      uploadConcurrency: toInteger(group.uploadConcurrency, 1),
      downloadConcurrency: toInteger(group.downloadConcurrency, 3),
      aggregateConcurrency: toInteger(group.aggregateConcurrency, 4),
      requestRatePerSecond: toInteger(group.requestRatePerSecond, 5),
      adaptiveEnabled: Boolean(group.adaptiveEnabled),
      minimumAdaptiveUploadKbps: bytesToKbps(toNumber(group.minimumAdaptiveUploadBps, 25000)),
      minimumAdaptiveDownloadKbps: bytesToKbps(toNumber(group.minimumAdaptiveDownloadBps, 25000)),
      adaptiveDecreaseFactor: toNumber(group.adaptiveDecreaseFactor, 0.5),
      adaptiveIncreaseStepKbps: bytesToKbps(toNumber(group.adaptiveIncreaseStepBps, 25000)),
      initialCircuitCooldownSeconds: toInteger(group.initialCircuitCooldownSeconds, 60),
      maximumCircuitCooldownSeconds: toInteger(group.maximumCircuitCooldownSeconds, 900),
    })
  }, [])

  const updateThroughput = useCallback((systemInfo) => {
    const firstGroup = Array.isArray(systemInfo?.storage?.bandwidth?.groups) ? systemInfo.storage.bandwidth.groups[0] : null
    if (!firstGroup) {
      throughputRef.current = {
        measuredAtMs: 0,
        uploadedBytes: 0,
        downloadedBytes: 0,
      }
      setThroughput({
        uploadBytesPerSecond: null,
        downloadBytesPerSecond: null,
        initialized: false,
      })
      return
    }

    const nowMs = Date.now()
    const uploadedBytes = toNumber(firstGroup.uploadedBytes, 0)
    const downloadedBytes = toNumber(firstGroup.downloadedBytes, 0)
    const previous = throughputRef.current
    throughputRef.current = { measuredAtMs: nowMs, uploadedBytes, downloadedBytes }
    if (!previous.measuredAtMs || nowMs <= previous.measuredAtMs) {
      setThroughput({
        uploadBytesPerSecond: null,
        downloadBytesPerSecond: null,
        initialized: true,
      })
      return
    }

    const elapsedSeconds = (nowMs - previous.measuredAtMs) / 1000
    const deltaUpload = Math.max(0, uploadedBytes - previous.uploadedBytes)
    const deltaDownload = Math.max(0, downloadedBytes - previous.downloadedBytes)
    setThroughput({
      uploadBytesPerSecond: elapsedSeconds > 0 ? Math.round(deltaUpload / elapsedSeconds) : null,
      downloadBytesPerSecond: elapsedSeconds > 0 ? Math.round(deltaDownload / elapsedSeconds) : null,
      initialized: true,
    })
  }, [])

  const loadData = useCallback(async (background = false) => {
    if (background) setRefreshing(true)
    else setLoading(true)
    try {
      const [groupResult, systemInfo, jobsResult] = await Promise.all([
        api.listStorageResourceGroups(),
        api.getPlatformSystemInfo(),
        api.listStorageSyncJobs({ page: 1, pageSize: 20 }),
      ])
      const firstGroup = Array.isArray(groupResult?.groups) ? groupResult.groups[0] : null
      setResourceGroup(firstGroup)
      setRuntime(systemInfo?.storage || null)
      updateThroughput(systemInfo)
      setSyncJobs(Array.isArray(jobsResult?.jobs) ? jobsResult.jobs : [])
      if (firstGroup?.id) {
        const auditResult = await api.listStorageResourceGroupAudits(firstGroup.id, { limit: 20 })
        setAudits(Array.isArray(auditResult?.audits) ? auditResult.audits : [])
      } else {
        setAudits([])
      }
      if (!background) hydrateForm(firstGroup)
      setError('')
    } catch (requestError) {
      setError(api.getApiMessage(requestError, 'Không thể tải Storage Operations'))
      setSuccess('')
    } finally {
      if (background) setRefreshing(false)
      else setLoading(false)
    }
  }, [api, hydrateForm, updateThroughput])

  useEffect(() => {
    void loadData(false)
  }, [loadData])

  useEffect(() => {
    if (pollingRef.current) clearInterval(pollingRef.current)
    pollingRef.current = setInterval(() => {
      void loadData(true)
    }, 10000)
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current)
      pollingRef.current = null
    }
  }, [loadData])

  const onChangeNumber = (field) => (event) => {
    const value = Number(event?.target?.value || 0)
    setForm((prev) => ({ ...prev, [field]: Number.isFinite(value) ? value : 0 }))
  }

  const scheduler = runtime?.health || {}
  const worker = runtime?.syncWorker || {}
  const limiterGroups = useMemo(() => Array.isArray(runtime?.bandwidth?.groups) ? runtime.bandwidth.groups : [], [runtime])
  const firstLimiterGroup = limiterGroups[0] || null

  const saveConfig = async () => {
    if (!resourceGroup?.id) return
    try {
      setSaving(true)
      setError('')
      const payload = {
        name: form.name,
        providerUploadBandwidthBps: mbpsToBytes(form.providerUploadMbps),
        providerDownloadBandwidthBps: mbpsToBytes(form.providerDownloadMbps),
        configuredUploadLimitBps: kbpsToBytes(form.configuredUploadLimitKbps),
        configuredDownloadLimitBps: kbpsToBytes(form.configuredDownloadLimitKbps),
        uploadConcurrency: toInteger(form.uploadConcurrency),
        downloadConcurrency: toInteger(form.downloadConcurrency),
        aggregateConcurrency: toInteger(form.aggregateConcurrency),
        requestRatePerSecond: toInteger(form.requestRatePerSecond),
        adaptiveEnabled: Boolean(form.adaptiveEnabled),
        minimumAdaptiveUploadBps: kbpsToBytes(form.minimumAdaptiveUploadKbps),
        minimumAdaptiveDownloadBps: kbpsToBytes(form.minimumAdaptiveDownloadKbps),
        adaptiveDecreaseFactor: toNumber(form.adaptiveDecreaseFactor, 0.5),
        adaptiveIncreaseStepBps: kbpsToBytes(form.adaptiveIncreaseStepKbps),
        initialCircuitCooldownSeconds: toInteger(form.initialCircuitCooldownSeconds),
        maximumCircuitCooldownSeconds: toInteger(form.maximumCircuitCooldownSeconds),
      }

      await api.updateStorageResourceGroup(resourceGroup.id, payload)
      await loadData(false)
      setSuccess('Đã lưu cấu hình Storage thành công.')
    } catch (requestError) {
      setError(api.getApiMessage(requestError, 'Không thể cập nhật cấu hình Storage'))
      setSuccess('')
    } finally {
      setSaving(false)
    }
  }

  const updateWorkerState = useCallback(async (enabled) => {
    if (workerActionInFlightRef.current) return
    if (worker?.forceDisabled && enabled) {
      setError('Không thể tiếp tục đồng bộ: worker đang bị cưỡng chế vô hiệu hóa ở cấp triển khai (STORAGE_SYNC_WORKER_FORCE_DISABLED=true).')
      setSuccess('')
      return
    }

    workerActionInFlightRef.current = true
    setSwitchingWorkerState(true)
    setError('')
    setSuccess('')
    try {
      if (enabled) await api.resumeStorageSyncWorker()
      else await api.pauseStorageSyncWorker()
      await loadData(false)
      setSuccess(enabled ? 'Đã gửi lệnh tiếp tục đồng bộ thành công.' : 'Đã gửi lệnh tạm dừng đồng bộ thành công.')
    } catch (requestError) {
      setError(api.getApiMessage(requestError, enabled ? 'Không thể tiếp tục đồng bộ' : 'Không thể tạm dừng đồng bộ'))
    } finally {
      workerActionInFlightRef.current = false
      setSwitchingWorkerState(false)
    }
  }, [api, loadData, worker?.forceDisabled])

  const configuredUploadBytesPerSecond = toNumber(runtime?.config?.s3UploadBytesPerSecond, resourceGroup?.configuredUploadLimitBps || 0)
  const configuredDownloadBytesPerSecond = toNumber(runtime?.config?.s3DownloadBytesPerSecond, resourceGroup?.configuredDownloadLimitBps || 0)
  const configuredAggregateBytesPerSecond = toNumber(runtime?.config?.s3AggregateBytesPerSecond, configuredUploadBytesPerSecond + configuredDownloadBytesPerSecond)

  const effectiveBandwidthText = firstLimiterGroup
    ? `${formatKbps(firstLimiterGroup.effectiveUploadBps)} / ${formatKbps(firstLimiterGroup.effectiveDownloadBps)}`
    : 'Adaptive limiter chưa khởi tạo (chưa có stream upload/download nào chạy).'
  const throughputText = !throughput.initialized
    ? 'Chưa khởi tạo'
    : throughput.uploadBytesPerSecond === null || throughput.downloadBytesPerSecond === null
      ? 'Đang chờ đủ dữ liệu đo'
      : `${formatKbps(throughput.uploadBytesPerSecond)} / ${formatKbps(throughput.downloadBytesPerSecond)}`

  if (loading) {
    return <div className='container-fluid py-4'><CSpinner size='sm' /></div>
  }

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm mb-3'>
        <CCardHeader><strong>Quản trị vận hành Storage</strong></CCardHeader>
        <CCardBody>
          {error ? <CAlert color='danger'>{error}</CAlert> : null}
          {success ? <CAlert color='success'>{success}</CAlert> : null}
          <div className='d-flex justify-content-between align-items-center mb-3'>
            <div className='small text-medium-emphasis'>
              Nguồn cấu hình runtime: {text(runtime?.runtimeSource?.source)} · revision {text(runtime?.runtimeSource?.revision)} · cập nhật {refreshing ? 'đang làm mới...' : 'ổn định'}
            </div>
            <CButton size='sm' color='secondary' disabled={refreshing} onClick={() => loadData(true)}>Làm mới</CButton>
          </div>

          <h6 className='mb-3'>Cấu hình băng thông và điều phối</h6>
          <div className='row g-3'>
            <div className='col-md-4'>
              <CFormLabel>Tên resource group</CFormLabel>
              <CFormInput value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event?.target?.value || '' }))} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Băng thông provider upload (Mbps)</CFormLabel>
              <CFormInput type='number' step='0.1' value={form.providerUploadMbps} onChange={onChangeNumber('providerUploadMbps')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Băng thông provider download (Mbps)</CFormLabel>
              <CFormInput type='number' step='0.1' value={form.providerDownloadMbps} onChange={onChangeNumber('providerDownloadMbps')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Giới hạn upload COGI (KB/s)</CFormLabel>
              <CFormInput type='number' value={form.configuredUploadLimitKbps} onChange={onChangeNumber('configuredUploadLimitKbps')} />
              <div className='small text-medium-emphasis mt-1'>
                {formatPercent(kbpsToBytes(form.configuredUploadLimitKbps), mbpsToBytes(form.providerUploadMbps))} so với provider upload
              </div>
            </div>
            <div className='col-md-4'>
              <CFormLabel>Giới hạn download COGI (KB/s)</CFormLabel>
              <CFormInput type='number' value={form.configuredDownloadLimitKbps} onChange={onChangeNumber('configuredDownloadLimitKbps')} />
              <div className='small text-medium-emphasis mt-1'>
                {formatPercent(kbpsToBytes(form.configuredDownloadLimitKbps), mbpsToBytes(form.providerDownloadMbps))} so với provider download
              </div>
            </div>
            <div className='col-md-4'>
              <CFormLabel>Giới hạn request (req/s)</CFormLabel>
              <CFormInput type='number' value={form.requestRatePerSecond} onChange={onChangeNumber('requestRatePerSecond')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Upload concurrency</CFormLabel>
              <CFormInput type='number' value={form.uploadConcurrency} onChange={onChangeNumber('uploadConcurrency')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Download concurrency</CFormLabel>
              <CFormInput type='number' value={form.downloadConcurrency} onChange={onChangeNumber('downloadConcurrency')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Aggregate concurrency</CFormLabel>
              <CFormInput type='number' value={form.aggregateConcurrency} onChange={onChangeNumber('aggregateConcurrency')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Adaptive upload tối thiểu (KB/s)</CFormLabel>
              <CFormInput type='number' value={form.minimumAdaptiveUploadKbps} onChange={onChangeNumber('minimumAdaptiveUploadKbps')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Adaptive download tối thiểu (KB/s)</CFormLabel>
              <CFormInput type='number' value={form.minimumAdaptiveDownloadKbps} onChange={onChangeNumber('minimumAdaptiveDownloadKbps')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Bước tăng adaptive (KB/s)</CFormLabel>
              <CFormInput type='number' value={form.adaptiveIncreaseStepKbps} onChange={onChangeNumber('adaptiveIncreaseStepKbps')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Hệ số giảm adaptive</CFormLabel>
              <CFormInput type='number' step='0.01' value={form.adaptiveDecreaseFactor} onChange={(event) => setForm((prev) => ({ ...prev, adaptiveDecreaseFactor: Number(event?.target?.value || 0.5) }))} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Circuit cooldown ban đầu (giây)</CFormLabel>
              <CFormInput type='number' value={form.initialCircuitCooldownSeconds} onChange={onChangeNumber('initialCircuitCooldownSeconds')} />
            </div>
            <div className='col-md-4'>
              <CFormLabel>Circuit cooldown tối đa (giây)</CFormLabel>
              <CFormInput type='number' value={form.maximumCircuitCooldownSeconds} onChange={onChangeNumber('maximumCircuitCooldownSeconds')} />
            </div>
            <div className='col-md-12'>
              <CFormSwitch label='Bật adaptive bandwidth' checked={Boolean(form.adaptiveEnabled)} onChange={(event) => setForm((prev) => ({ ...prev, adaptiveEnabled: Boolean(event?.target?.checked) }))} />
            </div>
          </div>
          <div className='d-flex gap-2 mt-3'>
            <CButton color='primary' disabled={saving} onClick={saveConfig}>Lưu cấu hình</CButton>
            <CButton color='secondary' variant='outline' disabled={saving} onClick={() => hydrateForm(resourceGroup)}>Khôi phục theo giá trị hiện tại</CButton>
          </div>
        </CCardBody>
      </CCard>

      <CCard className='border-0 shadow-sm mb-3'>
        <CCardHeader><strong>Runtime trực tiếp và Adaptive</strong></CCardHeader>
        <CCardBody>
          <CTable responsive bordered small>
            <CTableBody>
              <CTableRow><CTableDataCell><strong>Configured upload/download</strong></CTableDataCell><CTableDataCell>{formatKbps(configuredUploadBytesPerSecond)} / {formatKbps(configuredDownloadBytesPerSecond)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Configured aggregate</strong></CTableDataCell><CTableDataCell>{formatKbps(configuredAggregateBytesPerSecond)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Effective adaptive upload/download</strong></CTableDataCell><CTableDataCell>{effectiveBandwidthText}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Actual throughput upload/download</strong></CTableDataCell><CTableDataCell>{throughputText}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Tổng bytes upload/download</strong></CTableDataCell><CTableDataCell>{toInteger(firstLimiterGroup?.uploadedBytes)} / {toInteger(firstLimiterGroup?.downloadedBytes)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Stream đang hoạt động upload/download</strong></CTableDataCell><CTableDataCell>{toInteger(runtime?.bandwidth?.activeUploadStreams)} / {toInteger(runtime?.bandwidth?.activeDownloadStreams)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Provider upload/download</strong></CTableDataCell><CTableDataCell>{formatMbps(mbpsToBytes(form.providerUploadMbps))} / {formatMbps(mbpsToBytes(form.providerDownloadMbps))}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Consecutive throttling (PUT)</strong></CTableDataCell><CTableDataCell>{toInteger(scheduler?.upstreamFailure?.consecutivePutThrottlingCount)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Cooldown hiện tại / tối đa</strong></CTableDataCell><CTableDataCell>{toInteger(scheduler?.cooldownSeconds)}s / {toInteger(scheduler?.maxCooldownSeconds)}s</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Lần retry tiếp theo</strong></CTableDataCell><CTableDataCell>{formatDateTimeVn(scheduler?.nextRetryAt)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Lỗi upstream gần nhất</strong></CTableDataCell><CTableDataCell>{text(scheduler?.upstreamFailure?.lastError?.code)} · HTTP {text(scheduler?.upstreamFailure?.lastError?.httpStatus)} · {text(scheduler?.upstreamFailure?.lastError?.message)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>PUT thành công gần nhất</strong></CTableDataCell><CTableDataCell>{formatDateTimeVn(scheduler?.upstreamFailure?.lastSuccessfulPutAt)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Trạng thái worker</strong></CTableDataCell><CTableDataCell>{text(worker?.status)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Trạng thái điều khiển</strong></CTableDataCell><CTableDataCell>{text(worker?.controlStatus)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Trạng thái thực tế</strong></CTableDataCell><CTableDataCell>{text(worker?.runtimeHealth)}</CTableDataCell></CTableRow>
              <CTableRow><CTableDataCell><strong>Cưỡng chế vô hiệu hóa (triển khai)</strong></CTableDataCell><CTableDataCell>{worker?.forceDisabled ? 'Bật' : 'Tắt'}</CTableDataCell></CTableRow>
            </CTableBody>
          </CTable>
          <div className='d-flex gap-2 mt-3'>
            <CButton color='warning' disabled={switchingWorkerState || worker?.forceDisabled || worker?.controlStatus === 'PAUSED' || worker?.controlStatus === 'PAUSING'} onClick={() => updateWorkerState(false)}>
              {switchingWorkerState ? 'Đang xử lý...' : 'Tạm dừng đồng bộ'}
            </CButton>
            <CButton color='success' disabled={switchingWorkerState || worker?.forceDisabled || worker?.controlStatus === 'RUNNING'} onClick={() => updateWorkerState(true)}>
              {switchingWorkerState ? 'Đang xử lý...' : 'Tiếp tục đồng bộ'}
            </CButton>
          </div>
          {worker?.forceDisabled ? (
            <div className='small text-danger mt-2'>
              Worker bị cưỡng chế vô hiệu hóa ở cấp triển khai (STORAGE_SYNC_WORKER_FORCE_DISABLED=true), không thể tiếp tục đồng bộ từ giao diện.
            </div>
          ) : null}
        </CCardBody>
      </CCard>

      <CCard className='border-0 shadow-sm mb-3'>
        <CCardHeader><strong>Sync jobs (20 bản ghi mới nhất)</strong></CCardHeader>
        <CCardBody>
          <CTable responsive bordered small>
            <CTableHead>
              <CTableRow>
                <CTableHeaderCell>ID</CTableHeaderCell>
                <CTableHeaderCell>FileAsset</CTableHeaderCell>
                <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                <CTableHeaderCell>Số lần thử</CTableHeaderCell>
                <CTableHeaderCell>Kích thước</CTableHeaderCell>
                <CTableHeaderCell>Retry tiếp theo</CTableHeaderCell>
                <CTableHeaderCell>Lỗi gần nhất</CTableHeaderCell>
              </CTableRow>
            </CTableHead>
            <CTableBody>
              {syncJobs.map((job) => (
                <CTableRow key={job.id}>
                  <CTableDataCell>{job.id}</CTableDataCell>
                  <CTableDataCell>{text(job.file_asset_id)}</CTableDataCell>
                  <CTableDataCell>{text(job.status)}</CTableDataCell>
                  <CTableDataCell>{toInteger(job.attempt_count)}</CTableDataCell>
                  <CTableDataCell>{formatFileSize(job.file_size)}</CTableDataCell>
                  <CTableDataCell>{formatDateTimeVn(job.nextRetryAt)}</CTableDataCell>
                  <CTableDataCell>{text(job.last_error_classification)} / {text(job.last_error_message)}</CTableDataCell>
                </CTableRow>
              ))}
              {!syncJobs.length ? <CTableRow><CTableDataCell colSpan={7}>Không có sync job</CTableDataCell></CTableRow> : null}
            </CTableBody>
          </CTable>
        </CCardBody>
      </CCard>

      <CCard className='border-0 shadow-sm'>
        <CCardHeader><strong>Audit cấu hình</strong></CCardHeader>
        <CCardBody>
          <CTable responsive bordered small>
            <CTableHead>
              <CTableRow>
                <CTableHeaderCell>Thời điểm (GMT+7)</CTableHeaderCell>
                <CTableHeaderCell>Người thay đổi</CTableHeaderCell>
                <CTableHeaderCell>Revision</CTableHeaderCell>
                <CTableHeaderCell>Thay đổi</CTableHeaderCell>
              </CTableRow>
            </CTableHead>
            <CTableBody>
              {audits.map((audit) => {
                const changes = buildAuditChangeRows(audit)
                const actorName = text(audit?.actor?.fullName || audit?.actor?.username || audit?.actor?.email, '')
                const actorId = text(audit?.actorUserId, '')
                return (
                  <CTableRow key={audit.id}>
                    <CTableDataCell>{formatDateTimeVn(audit.createdAt)}</CTableDataCell>
                    <CTableDataCell>{actorName ? `${actorName} (ID ${actorId || '-'})` : `ID ${actorId || '-'}`}</CTableDataCell>
                    <CTableDataCell>{text(audit.revisionBefore)} → {text(audit.revisionAfter)}</CTableDataCell>
                    <CTableDataCell>
                      {changes.length
                        ? changes.map((item) => (
                          <div key={item.key}>{item.label}: {text(item.before)} → {text(item.after)}</div>
                        ))
                        : 'Không có thay đổi dữ liệu'}
                    </CTableDataCell>
                  </CTableRow>
                )
              })}
              {!audits.length ? <CTableRow><CTableDataCell colSpan={4}>Chưa có audit log</CTableDataCell></CTableRow> : null}
            </CTableBody>
          </CTable>
        </CCardBody>
      </CCard>
    </div>
  )
}
