import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CAlert, CBadge, CButton, CCard, CCardBody, CCardHeader, CSpinner, CTable, CTableBody, CTableDataCell, CTableHead, CTableHeaderCell, CTableRow } from '@coreui/react'
import {
  cancelStorageSyncJob,
  getApiMessage,
  getPlatformSystemInfo,
  listStorageSyncJobs,
  pauseStorageSyncWorker,
  resumeStorageSyncWorker,
  retryStorageSyncJob,
} from '../services/platformApi'

const frontendReleaseId = String(import.meta.env.VITE_COGI_RELEASE_ID || '').trim()
const frontendVersion = String(import.meta.env.VITE_COGI_FRONTEND_VERSION || '').trim()
const frontendBuildTime = String(import.meta.env.VITE_COGI_BUILD_TIME || '').trim()
const frontendGitCommit = String(import.meta.env.VITE_COGI_GIT_COMMIT || '').trim()
const frontendReleaseType = String(import.meta.env.VITE_COGI_RELEASE_TYPE || 'APP_UPDATE').trim()

function text(value, fallback = 'Không xác định') {
  const normalized = String(value ?? '').trim()
  return normalized || fallback
}

export default function PlatformSystemInfoPage() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [data, setData] = useState(null)
  const [jobs, setJobs] = useState([])
  const [jobsLoading, setJobsLoading] = useState(true)
  const [actionBusy, setActionBusy] = useState(false)

  const loadStorageJobs = () => {
    setJobsLoading(true)
    return listStorageSyncJobs({ page: 1, pageSize: 20 })
      .then((response) => setJobs(Array.isArray(response?.jobs) ? response.jobs : []))
      .catch((requestError) => setError(getApiMessage(requestError, 'Không thể tải hàng đợi đồng bộ Storage')))
      .finally(() => setJobsLoading(false))
  }

  useEffect(() => {
    getPlatformSystemInfo()
      .then(setData)
      .catch((requestError) => setError(getApiMessage(requestError, 'Không thể tải thông tin hệ thống')))
      .finally(() => setLoading(false))
    void loadStorageJobs()
  }, [])

  const database = data?.database || {}
  const storage = data?.storage || {}
  const syncQueue = storage?.syncQueue || {}
  const syncCounts = syncQueue?.counts || {}
  const syncWorker = storage?.syncWorker || {}
  const scheduler = storage?.health || {}
  const pending = storage?.pending || {}
  const cache = storage?.cache || {}
  const releaseMismatch = Boolean(
    data?.releaseId
    && frontendReleaseId
    && data.releaseId !== frontendReleaseId
    && frontendReleaseType !== 'FRONTEND_ONLY',
  )
  const versionMismatch = Boolean(data?.frontendExpectedVersion && frontendVersion && data.frontendExpectedVersion !== frontendVersion)

  const runAction = async (handler, confirmMessage) => {
    if (confirmMessage && !window.confirm(confirmMessage)) return
    try {
      setActionBusy(true)
      await handler()
      await Promise.all([
        getPlatformSystemInfo().then(setData),
        loadStorageJobs(),
      ])
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Thao tác thất bại'))
    } finally {
      setActionBusy(false)
    }
  }

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm'>
        <CCardHeader><strong>Thông tin hệ thống</strong></CCardHeader>
        <CCardBody>
          {error ? <CAlert color='danger'>{error}</CAlert> : null}
          {loading ? <CSpinner size='sm' /> : data ? (
            <>
              <div className='d-flex gap-2 flex-wrap mb-3'>
                <CBadge color={data.environment === 'PRODUCTION' ? 'danger' : 'info'}>{text(data.environment)}</CBadge>
                <CBadge color={releaseMismatch ? 'warning' : 'success'}>Release {text(data.releaseId)}</CBadge>
                {database.connectionStatus === 'CONNECTED' ? <CBadge color='success'>Database kết nối</CBadge> : <CBadge color='danger'>Database lỗi</CBadge>}
              </div>
              {database.matchesExpected === false ? (
                <CAlert color='danger'><strong>Cảnh báo:</strong> Database/schema thực tế không khớp cấu hình dự kiến.</CAlert>
              ) : null}
              {releaseMismatch || versionMismatch ? (
                <CAlert color='warning'>Frontend và backend không cùng bộ phát hành dự kiến.</CAlert>
              ) : null}
              <CTable responsive bordered>
                <CTableBody>
                  <CTableRow><CTableDataCell><strong>Môi trường</strong></CTableDataCell><CTableDataCell>{text(data.environment)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Release ID backend</strong></CTableDataCell><CTableDataCell>{text(data.releaseId)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Release ID frontend</strong></CTableDataCell><CTableDataCell>{text(frontendReleaseId)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Loại release frontend</strong></CTableDataCell><CTableDataCell>{text(frontendReleaseType)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Backend version</strong></CTableDataCell><CTableDataCell>{text(data.backendVersion)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Frontend version</strong></CTableDataCell><CTableDataCell>{text(frontendVersion)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Thời điểm triển khai</strong></CTableDataCell><CTableDataCell>{text(data.deployedAt)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Thời điểm build frontend</strong></CTableDataCell><CTableDataCell>{text(frontendBuildTime)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Git/artifact backend</strong></CTableDataCell><CTableDataCell>{text(data.gitCommit)} / {text(data.artifactChecksum)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Git frontend</strong></CTableDataCell><CTableDataCell>{text(frontendGitCommit)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Database configured</strong></CTableDataCell><CTableDataCell>{text(database.configuredName)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Database actual</strong></CTableDataCell><CTableDataCell>{text(database.actualName)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Schema actual</strong></CTableDataCell><CTableDataCell>{text(database.actualSchema)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>PostgreSQL version</strong></CTableDataCell><CTableDataCell>{text(database.postgresVersion)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>PostgreSQL instance ID</strong></CTableDataCell><CTableDataCell>{database.instanceStatus === 'UNAVAILABLE' ? 'Không thể đọc do quyền PostgreSQL' : text(database.instanceIdentifier)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Đối chiếu database</strong></CTableDataCell><CTableDataCell>{database.matchesExpected === true ? 'Khớp' : database.matchesExpected === false ? 'Không khớp' : database.instanceStatus === 'UNAVAILABLE' ? 'Chưa xác minh được instance' : 'Chưa cấu hình'}</CTableDataCell></CTableRow>
                </CTableBody>
              </CTable>

              <hr />
              <h6 className='mb-3'>Storage Sync</h6>
              <div className='mb-2'>
                <Link to='/platform/storage-operations'>Mở Storage Operations →</Link>
              </div>
              <CTable responsive bordered>
                <CTableBody>
                  <CTableRow><CTableDataCell><strong>Worker status</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.status, 'Disabled')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Worker instance</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.instanceId, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Worker PID</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.pid, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Worker started at</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.startedAt, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Last tick at</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.lastTickAt, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Last successful tick</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.lastSuccessfulTickAt, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Next tick at</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.nextTickAt, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Tick count</strong></CTableDataCell><CTableDataCell>{Number(syncWorker?.tickCount || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Worker busy</strong></CTableDataCell><CTableDataCell>{syncWorker?.busy ? 'Busy' : 'Idle'}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Last recovery at</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.lastRecoveryAt, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Recovered jobs count</strong></CTableDataCell><CTableDataCell>{Number(syncWorker?.recoveredJobsCount || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Last worker error</strong></CTableDataCell><CTableDataCell>{text(syncWorker?.lastError, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Circuit state</strong></CTableDataCell><CTableDataCell>{text(scheduler?.circuitState, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Circuit transitions (open/half-open/closed)</strong></CTableDataCell><CTableDataCell>{Number(scheduler?.circuitTransitions?.opened || 0)} / {Number(scheduler?.circuitTransitions?.halfOpened || 0)} / {Number(scheduler?.circuitTransitions?.closed || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Circuit delayed requests</strong></CTableDataCell><CTableDataCell>{Number(scheduler?.circuitDelays?.total || 0)} (open: {Number(scheduler?.circuitDelays?.open || 0)}, half-open: {Number(scheduler?.circuitDelays?.halfOpenBackground || 0)})</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Half-open probes (sent/success/failed)</strong></CTableDataCell><CTableDataCell>{Number(scheduler?.halfOpenProbe?.sent || 0)} / {Number(scheduler?.halfOpenProbe?.succeeded || 0)} / {Number(scheduler?.halfOpenProbe?.failed || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Pending files</strong></CTableDataCell><CTableDataCell>{Number(syncCounts?.PENDING || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Syncing files</strong></CTableDataCell><CTableDataCell>{Number(syncCounts?.SYNCING || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Retry wait</strong></CTableDataCell><CTableDataCell>{Number(syncCounts?.RETRY_WAIT || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Failed files</strong></CTableDataCell><CTableDataCell>{Number(syncCounts?.FAILED || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Expired syncing leases</strong></CTableDataCell><CTableDataCell>{Number(syncQueue?.expiredSyncingLeases || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Oldest pending age (seconds)</strong></CTableDataCell><CTableDataCell>{syncQueue?.oldestPendingAgeSeconds === null || syncQueue?.oldestPendingAgeSeconds === undefined ? '-' : Number(syncQueue?.oldestPendingAgeSeconds || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Oldest retry-wait age (seconds)</strong></CTableDataCell><CTableDataCell>{syncQueue?.oldestRetryWaitAgeSeconds === null || syncQueue?.oldestRetryWaitAgeSeconds === undefined ? '-' : Number(syncQueue?.oldestRetryWaitAgeSeconds || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Last successful sync at</strong></CTableDataCell><CTableDataCell>{text(syncQueue?.lastSuccessfulSyncAt || syncQueue?.lastSyncedAt, '-')}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Pending storage bytes</strong></CTableDataCell><CTableDataCell>{Number(pending?.sizeBytes || pending?.totalSize || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Pending reservations</strong></CTableDataCell><CTableDataCell>{Number(pending?.reservationBytes || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Pending quota remaining</strong></CTableDataCell><CTableDataCell>{Number(pending?.quotaRemainingBytes || 0)}</CTableDataCell></CTableRow>
                  <CTableRow><CTableDataCell><strong>Cache entries</strong></CTableDataCell><CTableDataCell>{Number(cache?.entryCount || 0)}</CTableDataCell></CTableRow>
                </CTableBody>
              </CTable>
              <div className='d-flex gap-2 mb-3'>
                <CButton size='sm' color='warning' disabled={actionBusy || syncWorker?.status === 'Paused' || syncWorker?.status === 'Disabled'} onClick={() => runAction(() => pauseStorageSyncWorker(), 'Tạm dừng Storage Sync Worker?')}>Pause worker</CButton>
                <CButton size='sm' color='success' disabled={actionBusy || syncWorker?.status !== 'Paused'} onClick={() => runAction(() => resumeStorageSyncWorker(), '')}>Resume worker</CButton>
              </div>
              {jobsLoading ? <CSpinner size='sm' /> : (
                <CTable responsive bordered small>
                  <CTableHead>
                    <CTableRow>
                      <CTableHeaderCell>ID</CTableHeaderCell>
                      <CTableHeaderCell>Status</CTableHeaderCell>
                      <CTableHeaderCell>Tenant</CTableHeaderCell>
                      <CTableHeaderCell>Attempts</CTableHeaderCell>
                      <CTableHeaderCell>Size</CTableHeaderCell>
                      <CTableHeaderCell>Created</CTableHeaderCell>
                      <CTableHeaderCell>Started</CTableHeaderCell>
                      <CTableHeaderCell>Updated</CTableHeaderCell>
                      <CTableHeaderCell>Retry at</CTableHeaderCell>
                      <CTableHeaderCell>Lease</CTableHeaderCell>
                      <CTableHeaderCell>Error</CTableHeaderCell>
                      <CTableHeaderCell>Actions</CTableHeaderCell>
                    </CTableRow>
                  </CTableHead>
                  <CTableBody>
                    {jobs.map((job) => (
                      <CTableRow key={job.id}>
                        <CTableDataCell>{job.id}</CTableDataCell>
                        <CTableDataCell>{text(job.status)}</CTableDataCell>
                        <CTableDataCell>{text(job.tenant_id)}</CTableDataCell>
                        <CTableDataCell>{Number(job.attempt_count || 0)}</CTableDataCell>
                        <CTableDataCell>{Number(job.file_size || 0)}</CTableDataCell>
                        <CTableDataCell>{text(job.createdAt || job.created_at, '-')}</CTableDataCell>
                        <CTableDataCell>{text(job.syncStartedAt || job.sync_started_at, '-')}</CTableDataCell>
                        <CTableDataCell>{text(job.updatedAt || job.updated_at, '-')}</CTableDataCell>
                        <CTableDataCell>{text(job.nextRetryAt || job.next_retry_at, '-')}</CTableDataCell>
                        <CTableDataCell>
                          <div>{text(job.lease_owner, '-')}</div>
                          <div className='small text-medium-emphasis'>{text(job.leaseExpiresAt || job.lease_expires_at, '-')}</div>
                        </CTableDataCell>
                        <CTableDataCell>
                          <div>{text(job.last_error_classification, '-')}</div>
                          <div className='small text-medium-emphasis'>{text(job.last_error_message, '-')}</div>
                        </CTableDataCell>
                        <CTableDataCell className='d-flex gap-1'>
                          <CButton size='sm' color='secondary' disabled={actionBusy || String(job.status || '').toUpperCase() !== 'FAILED'} onClick={() => runAction(() => retryStorageSyncJob(job.id), `Retry job #${job.id}?`)}>Retry</CButton>
                          <CButton size='sm' color='danger' disabled={actionBusy || ['SYNCED', 'CANCELLED'].includes(String(job.status || '').toUpperCase())} onClick={() => runAction(() => cancelStorageSyncJob(job.id), `Cancel job #${job.id}?`)}>Cancel</CButton>
                        </CTableDataCell>
                      </CTableRow>
                    ))}
                    {!jobs.length ? <CTableRow><CTableDataCell colSpan={12}>Không có sync job</CTableDataCell></CTableRow> : null}
                  </CTableBody>
                </CTable>
              )}
            </>
          ) : null}
        </CCardBody>
      </CCard>
    </div>
  )
}
