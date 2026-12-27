import os from 'node:os';
import { classifyStorageError } from './storage-error-taxonomy';

type SyncJobStatus = 'PENDING' | 'SYNCING' | 'RETRY_WAIT' | 'SYNCED' | 'FAILED' | 'CANCELLED';

const TABLE = 'storage_sync_jobs';
const LEASE_SECONDS = 60;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RECOVERY_BATCH = 100;

let workerPaused = false;
let workerRuntime: {
  enabled: boolean;
  running: boolean;
  desiredEnabled: boolean;
  forceDisabled: boolean;
  pauseRequested: boolean;
  instanceId: string;
  pid: number | null;
  intervalMs: number;
  startedAt: string | null;
  lastTickAt: string | null;
  lastSuccessfulTickAt: string | null;
  nextTickAt: string | null;
  tickCount: number;
  busy: boolean;
  lastRecoveryAt: string | null;
  recoveredJobsCount: number;
  lastError: string | null;
  lastErrorAt: string | null;
} = {
  enabled: true,
  running: false,
  desiredEnabled: true,
  forceDisabled: false,
  pauseRequested: false,
  instanceId: '',
  pid: null,
  intervalMs: 0,
  startedAt: null,
  lastTickAt: null,
  lastSuccessfulTickAt: null,
  nextTickAt: null,
  tickCount: 0,
  busy: false,
  lastRecoveryAt: null,
  recoveredJobsCount: 0,
  lastError: null,
  lastErrorAt: null,
};

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toPositiveInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function nowIso() {
  return new Date().toISOString();
}

function retryBackoffSeconds(attempt: number) {
  const base = Math.min(300, Math.floor(2 ** Math.max(0, attempt - 1)));
  const jitter = Math.floor(Math.random() * Math.max(2, Math.floor(base * 0.3)));
  return Math.max(1, base + jitter);
}

export function nonConsumingRetryBackoffSeconds() {
  const cooldown = toPositiveInt(process.env.STORAGE_CIRCUIT_BREAKER_COOLDOWN_SECONDS, 30);
  const jitter = Math.floor(Math.random() * Math.max(2, Math.floor(cooldown * 0.3)));
  return Math.max(5, cooldown + jitter);
}

const NON_CONSUMING_RETRY_ERROR_CODES = new Set([
  'STORAGE_CIRCUIT_OPEN',
  'STORAGE_HALF_OPEN_BACKGROUND',
  'STORAGE_QUEUE_TIMEOUT',
  'STORAGE_QUEUE_FULL',
]);

export function shouldConsumeStorageSyncAttempt(error: any) {
  const code = toText(error?.code || error?.Code || error?.name).toUpperCase();
  if (!code) return true;
  return !NON_CONSUMING_RETRY_ERROR_CODES.has(code);
}

function toDate(value: unknown): Date | null {
  const text = toText(value);
  if (!text) return null;
  const parsed = new Date(text);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function isStorageSyncLeaseExpired(job: any, now = new Date()) {
  const leaseExpiresAt = toDate(job?.lease_expires_at);
  if (!leaseExpiresAt) return true;
  return leaseExpiresAt.getTime() <= now.getTime();
}

function buildStorageSyncJobView(job: any) {
  const nowMs = Date.now();
  const leaseExpiresAt = toDate(job?.lease_expires_at);
  const nextRetryAt = toDate(job?.next_retry_at);
  const syncStartedAt = toDate(job?.sync_started_at);
  const createdAt = toDate(job?.created_at);
  const updatedAt = toDate(job?.updated_at);
  const waitRetrySeconds = nextRetryAt
    ? Math.max(0, Math.floor((nextRetryAt.getTime() - nowMs) / 1000))
    : null;
  const leaseRemainingSeconds = leaseExpiresAt
    ? Math.floor((leaseExpiresAt.getTime() - nowMs) / 1000)
    : null;

  return {
    ...job,
    createdAt: createdAt ? createdAt.toISOString() : null,
    syncStartedAt: syncStartedAt ? syncStartedAt.toISOString() : null,
    updatedAt: updatedAt ? updatedAt.toISOString() : null,
    nextRetryAt: nextRetryAt ? nextRetryAt.toISOString() : null,
    leaseExpiresAt: leaseExpiresAt ? leaseExpiresAt.toISOString() : null,
    waitRetrySeconds,
    leaseRemainingSeconds,
    leaseExpired: leaseExpiresAt ? leaseExpiresAt.getTime() <= nowMs : true,
  };
}

export function getStorageSyncWorkerState() {
  const nowMs = Date.now();
  const lastTickMs = toDate(workerRuntime.lastTickAt)?.getTime() || 0;
  const lastSuccessMs = toDate(workerRuntime.lastSuccessfulTickAt)?.getTime() || 0;
  const lastErrorMs = toDate(workerRuntime.lastErrorAt)?.getTime() || 0;
  const stallThresholdMs = Math.max(15_000, Math.max(1, workerRuntime.intervalMs || 1000) * 4);

  let runtimeHealth: 'Running' | 'Disabled' | 'Stalled' | 'Error' = 'Disabled';
  if (!workerRuntime.enabled) {
    runtimeHealth = 'Disabled';
  } else if (workerRuntime.running && lastTickMs > 0 && nowMs - lastTickMs > stallThresholdMs) {
    runtimeHealth = 'Stalled';
  } else if (workerRuntime.running && workerRuntime.lastError && (!lastSuccessMs || lastErrorMs >= lastSuccessMs)) {
    runtimeHealth = 'Error';
  } else if (workerRuntime.running) {
    runtimeHealth = 'Running';
  }

  let controlStatus: 'DISABLED' | 'PAUSING' | 'PAUSED' | 'RUNNING' = 'PAUSED';
  if (workerRuntime.forceDisabled) {
    controlStatus = workerRuntime.running || workerRuntime.busy ? 'PAUSING' : 'DISABLED';
  } else if (!workerRuntime.desiredEnabled) {
    controlStatus = workerRuntime.running || workerRuntime.busy ? 'PAUSING' : 'PAUSED';
  } else if (workerPaused || workerRuntime.pauseRequested) {
    controlStatus = workerRuntime.running || workerRuntime.busy ? 'PAUSING' : 'PAUSED';
  } else {
    controlStatus = 'RUNNING';
  }

  let status: 'Running' | 'Paused' | 'Disabled' | 'Stalled' | 'Error' = 'Disabled';
  if (controlStatus === 'DISABLED') {
    status = 'Disabled';
  } else if (controlStatus === 'PAUSING' || controlStatus === 'PAUSED') {
    status = 'Paused';
  } else if (runtimeHealth === 'Stalled') {
    status = 'Stalled';
  } else if (runtimeHealth === 'Error') {
    status = 'Error';
  } else if (runtimeHealth === 'Running') {
    status = 'Running';
  } else {
    status = 'Paused';
  }

  return {
    status,
    controlStatus,
    runtimeHealth,
    paused: workerPaused,
    desiredEnabled: workerRuntime.desiredEnabled,
    forceDisabled: workerRuntime.forceDisabled,
    pauseRequested: workerRuntime.pauseRequested,
    enabled: workerRuntime.enabled,
    running: workerRuntime.running,
    instanceId: workerRuntime.instanceId,
    pid: workerRuntime.pid,
    startedAt: workerRuntime.startedAt,
    lastTickAt: workerRuntime.lastTickAt,
    lastSuccessfulTickAt: workerRuntime.lastSuccessfulTickAt,
    nextTickAt: workerRuntime.nextTickAt,
    tickCount: workerRuntime.tickCount,
    busy: workerRuntime.busy,
    lastRecoveryAt: workerRuntime.lastRecoveryAt,
    recoveredJobsCount: workerRuntime.recoveredJobsCount,
    lastError: workerRuntime.lastError,
    lastErrorAt: workerRuntime.lastErrorAt,
  };
}

export function pauseStorageSyncWorker() {
  workerPaused = true;
  workerRuntime = {
    ...workerRuntime,
    pauseRequested: true,
  };
}

export function resumeStorageSyncWorker() {
  workerPaused = false;
  workerRuntime = {
    ...workerRuntime,
    pauseRequested: false,
  };
}

export function reportStorageSyncWorkerControl(input: {
  desiredEnabled?: boolean;
  forceDisabled?: boolean;
  pauseRequested?: boolean;
  enabled?: boolean;
}) {
  workerRuntime = {
    ...workerRuntime,
    desiredEnabled: input.desiredEnabled === undefined ? workerRuntime.desiredEnabled : input.desiredEnabled === true,
    forceDisabled: input.forceDisabled === undefined ? workerRuntime.forceDisabled : input.forceDisabled === true,
    pauseRequested: input.pauseRequested === undefined ? workerRuntime.pauseRequested : input.pauseRequested === true,
    enabled: input.enabled === undefined ? workerRuntime.enabled : input.enabled === true,
  };
}

export function reportStorageSyncWorkerStarted(input: { enabled: boolean; running: boolean; instanceId: string; pid: number; intervalMs: number }) {
  workerRuntime = {
    ...workerRuntime,
    enabled: input.enabled,
    running: input.running,
    pauseRequested: workerPaused,
    instanceId: toText(input.instanceId),
    pid: Number.isInteger(Number(input.pid)) ? Number(input.pid) : process.pid,
    intervalMs: Math.max(0, Number(input.intervalMs || 0)),
    startedAt: nowIso(),
    nextTickAt: input.running ? new Date(Date.now() + Math.max(0, Number(input.intervalMs || 0))).toISOString() : null,
    lastError: null,
    lastErrorAt: null,
  };
}

export function reportStorageSyncWorkerTick(input: { ok: boolean; intervalMs: number; busy: boolean }) {
  const tickAt = nowIso();
  workerRuntime = {
    ...workerRuntime,
    running: true,
    intervalMs: Math.max(0, Number(input.intervalMs || workerRuntime.intervalMs || 0)),
    lastTickAt: tickAt,
    lastSuccessfulTickAt: input.ok ? tickAt : workerRuntime.lastSuccessfulTickAt,
    tickCount: workerRuntime.tickCount + 1,
    busy: input.busy === true,
    nextTickAt: new Date(Date.now() + Math.max(0, Number(input.intervalMs || workerRuntime.intervalMs || 0))).toISOString(),
    lastError: input.ok ? workerRuntime.lastError : workerRuntime.lastError,
    lastErrorAt: input.ok ? workerRuntime.lastErrorAt : workerRuntime.lastErrorAt,
  };
}

export function reportStorageSyncWorkerRecovery(input: { recovered: number }) {
  if (Number(input.recovered || 0) <= 0) return;
  workerRuntime = {
    ...workerRuntime,
    lastRecoveryAt: nowIso(),
    recoveredJobsCount: workerRuntime.recoveredJobsCount + Math.max(0, Number(input.recovered || 0)),
  };
}

export function reportStorageSyncWorkerError(error: any) {
  workerRuntime = {
    ...workerRuntime,
    running: true,
    lastError: toText(error?.message || error) || 'Unknown worker error',
    lastErrorAt: nowIso(),
  };
}

export function reportStorageSyncWorkerStopped() {
  workerRuntime = {
    ...workerRuntime,
    running: false,
    busy: false,
    nextTickAt: null,
  };
}

export function resolveStorageSyncRunnerId() {
  const configured = toText(process.env.STORAGE_SYNC_RUNNER_ID);
  return configured || `${os.hostname()}:${process.pid}`;
}

export async function enqueueStorageSyncJob(input: {
  trx: any;
  tenantId: number;
  fileAssetId: number;
  storageConfigId: number | null;
  storageConfigMode: string;
  objectKey: string;
  pendingRelativePath: string;
  checksum: string;
  fileSize: number;
  operation?: string;
  priority?: number;
}) {
  const operation = toText(input.operation).toUpperCase() || 'UPLOAD';
  const priority = Number.isFinite(Number(input.priority)) ? Number(input.priority) : 100;
  const row = {
    tenant_id: input.tenantId,
    file_asset_id: input.fileAssetId,
    storage_config_id: input.storageConfigId || null,
    storage_config_mode: toText(input.storageConfigMode) || 'S3_WRITE_BACK',
    object_key: toText(input.objectKey),
    pending_relative_path: toText(input.pendingRelativePath),
    checksum: toText(input.checksum) || null,
    file_size: Math.max(0, Number(input.fileSize || 0)),
    operation,
    status: 'PENDING',
    priority,
    attempt_count: 0,
    next_retry_at: null,
    lease_owner: null,
    lease_expires_at: null,
    sync_started_at: null,
    heartbeat_at: null,
    completed_at: null,
    cancelled_at: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };

  const inserted = await input.trx(TABLE).insert(row).returning(['id']);
  const first = Array.isArray(inserted) ? inserted[0] : inserted;
  return Number(first?.id || first || 0);
}

export async function claimNextStorageSyncJob(input: { runnerId: string; staleSeconds?: number }) {
  if (workerPaused) return null;
  const staleSeconds = toPositiveInt(input.staleSeconds, LEASE_SECONDS);
  const runnerId = toText(input.runnerId);
  const knex = strapi.db.connection;
  const now = new Date();
  const staleBefore = new Date(now.getTime() - staleSeconds * 1000);
  const leaseExpiresAt = new Date(now.getTime() + LEASE_SECONDS * 1000);

  return knex.transaction(async (trx: any) => {
    const candidate = await trx(TABLE)
      .select('*')
      .whereIn('status', ['PENDING', 'RETRY_WAIT', 'SYNCING'])
      .andWhere((builder: any) => {
        builder.whereNull('next_retry_at').orWhere('next_retry_at', '<=', now);
      })
      .andWhere((builder: any) => {
        builder
          .whereNull('lease_expires_at')
          .orWhere('lease_expires_at', '<=', now)
          .orWhere((inner: any) => inner.whereNull('lease_expires_at').andWhere('heartbeat_at', '<=', staleBefore));
      })
      .orderBy([{ column: 'priority', order: 'asc' }, { column: 'created_at', order: 'asc' }, { column: 'id', order: 'asc' }])
      .forUpdate()
      .skipLocked()
      .first();

    if (!candidate?.id) return null;

    const updated = await trx(TABLE)
      .where({ id: candidate.id })
      .andWhere((builder: any) => {
        builder
          .whereNull('lease_expires_at')
          .orWhere('lease_expires_at', '<=', now)
          .orWhere((inner: any) => inner.whereNull('lease_expires_at').andWhere('heartbeat_at', '<=', staleBefore));
      })
      .update({
        status: 'SYNCING',
        lease_owner: runnerId,
        lease_expires_at: leaseExpiresAt.toISOString(),
        sync_started_at: nowIso(),
        heartbeat_at: nowIso(),
        updated_at: nowIso(),
      });

    if (!updated) return null;

    await trx('file_assets')
      .where({ id: candidate.file_asset_id })
      .whereIn('storage_sync_status', ['PENDING', 'RETRY_WAIT', 'FAILED', 'SYNCING'])
      .update({
        storage_sync_status: 'SYNCING',
        storage_sync_updated_at: nowIso(),
      });

    return {
      ...candidate,
      status: 'SYNCING' as SyncJobStatus,
      lease_owner: runnerId,
      lease_expires_at: leaseExpiresAt.toISOString(),
      sync_started_at: nowIso(),
      heartbeat_at: nowIso(),
    };
  });
}

export async function recoverExpiredStorageSyncLeases(input: { batchSize?: number } = {}) {
  const batchSize = Math.max(1, Math.min(500, toPositiveInt(input.batchSize, DEFAULT_RECOVERY_BATCH)));
  const now = new Date();
  const nowValue = nowIso();
  const knex = strapi.db.connection;
  return knex.transaction(async (trx: any) => {
    const stale = await trx(TABLE)
      .select(['id', 'file_asset_id'])
      .where({ status: 'SYNCING' })
      .andWhere((builder: any) => {
        builder.whereNull('lease_expires_at').orWhere('lease_expires_at', '<=', now);
      })
      .orderBy([{ column: 'updated_at', order: 'asc' }, { column: 'id', order: 'asc' }])
      .limit(batchSize)
      .forUpdate()
      .skipLocked();

    if (!Array.isArray(stale) || stale.length === 0) {
      return { recovered: 0, jobIds: [] as number[] };
    }

    const staleIds = stale.map((row: any) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
    if (staleIds.length === 0) {
      return { recovered: 0, jobIds: [] as number[] };
    }

    await trx(TABLE)
      .whereIn('id', staleIds)
      .where({ status: 'SYNCING' })
      .update({
        status: 'RETRY_WAIT',
        next_retry_at: nowValue,
        lease_owner: null,
        lease_expires_at: null,
        sync_started_at: null,
        last_error_classification: 'LEASE_EXPIRED_RECOVERY',
        last_error_message: 'Sync lease expired before completion; queued for safe recovery retry',
        updated_at: nowValue,
      });

    const fileAssetIds = stale
      .map((row: any) => Number(row.file_asset_id))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (fileAssetIds.length > 0) {
      await trx('file_assets')
        .whereIn('id', fileAssetIds)
        .whereIn('storage_sync_status', ['PENDING', 'SYNCING', 'RETRY_WAIT'])
        .update({
          storage_sync_status: 'RETRY_WAIT',
          storage_sync_error_code: 'LEASE_EXPIRED_RECOVERY',
          storage_sync_updated_at: nowValue,
        });
    }

    return {
      recovered: staleIds.length,
      jobIds: staleIds,
    };
  });
}

export async function heartbeatStorageSyncJob(jobId: number, runnerId: string) {
  const leaseExpiresAt = new Date(Date.now() + LEASE_SECONDS * 1000).toISOString();
  await strapi.db.connection(TABLE)
    .where({ id: jobId, lease_owner: runnerId })
    .whereIn('status', ['SYNCING'])
    .update({
      heartbeat_at: nowIso(),
      lease_expires_at: leaseExpiresAt,
      updated_at: nowIso(),
    });
}

export async function markStorageSyncJobSynced(input: { jobId: number; runnerId: string; objectVersion?: string | null }) {
  const updated = await strapi.db.connection.transaction(async (trx: any) => {
    const job = await trx(TABLE)
      .where({ id: input.jobId, lease_owner: input.runnerId })
      .whereIn('status', ['SYNCING'])
      .first();
    if (!job?.id) return false;

    await trx(TABLE)
      .where({ id: input.jobId })
      .update({
        status: 'SYNCED',
        lease_owner: null,
        lease_expires_at: null,
        heartbeat_at: nowIso(),
        completed_at: nowIso(),
        updated_at: nowIso(),
      });

    await trx('file_assets')
      .where({ id: job.file_asset_id })
      .update({
        storage_sync_status: 'SYNCED',
        storage_sync_error_code: null,
        storage_sync_updated_at: nowIso(),
        storage_object_version: toText(input.objectVersion) || null,
        pending_relative_path: null,
      });
    return true;
  });
  return updated === true;
}

export async function markStorageSyncJobFailed(input: {
  jobId: number;
  runnerId: string;
  error: any;
  maxAttempts?: number;
}) {
  const maxAttempts = toPositiveInt(input.maxAttempts, DEFAULT_MAX_ATTEMPTS);
  await strapi.db.connection.transaction(async (trx: any) => {
    const job = await trx(TABLE)
      .where({ id: input.jobId, lease_owner: input.runnerId })
      .whereIn('status', ['SYNCING'])
      .first();
    if (!job?.id) return;

    const currentAttempt = Math.max(0, Number(job.attempt_count || 0));
    const consumesAttempt = shouldConsumeStorageSyncAttempt(input.error);
    const attempt = consumesAttempt ? currentAttempt + 1 : currentAttempt;
    const classification = classifyStorageError(input.error);
    const shouldRetry = attempt < maxAttempts && !['ACCESS_DENIED', 'OBJECT_NOT_FOUND', 'FILE_SIZE_LIMIT_EXCEEDED'].includes(classification);

    if (shouldRetry) {
      const delaySeconds = consumesAttempt
        ? retryBackoffSeconds(Math.max(1, attempt))
        : nonConsumingRetryBackoffSeconds();
      const nextRetryAt = new Date(Date.now() + delaySeconds * 1000).toISOString();
      await trx(TABLE)
        .where({ id: input.jobId })
        .update({
          status: 'RETRY_WAIT',
          attempt_count: attempt,
          next_retry_at: nextRetryAt,
          sync_started_at: null,
          last_error_classification: classification,
          last_error_message: toText(input.error?.message).slice(0, 2048) || null,
          lease_owner: null,
          lease_expires_at: null,
          heartbeat_at: nowIso(),
          updated_at: nowIso(),
        });
      await trx('file_assets')
        .where({ id: job.file_asset_id })
        .update({
          storage_sync_status: 'RETRY_WAIT',
          storage_sync_error_code: classification,
          storage_sync_updated_at: nowIso(),
        });
      return;
    }

    await trx(TABLE)
      .where({ id: input.jobId })
      .update({
        status: 'FAILED',
        attempt_count: attempt,
        next_retry_at: null,
        sync_started_at: null,
        last_error_classification: classification,
        last_error_message: toText(input.error?.message).slice(0, 2048) || null,
        lease_owner: null,
        lease_expires_at: null,
        heartbeat_at: nowIso(),
        updated_at: nowIso(),
      });
    await trx('file_assets')
      .where({ id: job.file_asset_id })
      .update({
        storage_sync_status: 'FAILED',
        storage_sync_error_code: classification,
        storage_sync_updated_at: nowIso(),
      });
  });
}

export async function listStorageSyncJobs(params: { page?: number; pageSize?: number; status?: string; tenantId?: number } = {}) {
  const page = Math.max(1, Number(params.page || 1));
  const pageSize = Math.max(1, Math.min(200, Number(params.pageSize || 20)));
  const where: Record<string, any> = {};
  if (toText(params.status)) where.status = toText(params.status).toUpperCase();
  if (Number.isInteger(Number(params.tenantId)) && Number(params.tenantId) > 0) where.tenant_id = Number(params.tenantId);

  const knex = strapi.db.connection;
  const baseQuery = knex(TABLE).where(where);
  const countRows = await baseQuery.clone().count('id as count');
  const count = Number((countRows?.[0] as any)?.count || 0);
  const rows = await baseQuery
    .clone()
    .orderBy([{ column: 'updated_at', order: 'desc' }, { column: 'id', order: 'desc' }])
    .offset((page - 1) * pageSize)
    .limit(pageSize);

  return {
    data: (rows || []).map((row: any) => buildStorageSyncJobView(row)),
    pagination: {
      page,
      pageSize,
      pageCount: count > 0 ? Math.ceil(count / pageSize) : 1,
      total: count,
    },
  };
}

export async function retryFailedStorageSyncJob(jobId: number) {
  const nowValue = nowIso();
  return strapi.db.connection.transaction(async (trx: any) => {
    const row = await trx(TABLE)
      .where({ id: jobId })
      .whereIn('status', ['FAILED', 'CANCELLED'])
      .first();
    if (!row?.id) return false;

    await trx(TABLE)
      .where({ id: jobId })
      .update({
        status: 'PENDING',
        next_retry_at: null,
        attempt_count: 0,
        lease_owner: null,
        lease_expires_at: null,
        sync_started_at: null,
        last_error_classification: null,
        last_error_message: null,
        cancelled_at: null,
        updated_at: nowValue,
      });

    await trx('file_assets')
      .where({ id: row.file_asset_id })
      .whereIn('storage_sync_status', ['FAILED', 'CANCELLED', 'RETRY_WAIT', 'PENDING', 'SYNCING'])
      .update({
        storage_sync_status: 'PENDING',
        storage_sync_error_code: null,
        storage_sync_updated_at: nowValue,
      });

    return true;
  });
}

export async function cancelStorageSyncJob(jobId: number) {
  const updated = await strapi.db.connection(TABLE)
    .where({ id: jobId })
    .whereIn('status', ['PENDING', 'SYNCING', 'RETRY_WAIT', 'FAILED'])
    .update({
      status: 'CANCELLED',
      lease_owner: null,
      lease_expires_at: null,
      sync_started_at: null,
      next_retry_at: null,
      cancelled_at: nowIso(),
      updated_at: nowIso(),
    });
  return updated > 0;
}

export async function getStorageSyncQueueStats() {
  const knex = strapi.db.connection;
  const rows = await knex(TABLE)
    .select('status')
    .count('id as count')
    .groupBy('status');

  const stats: Record<string, number> = {
    PENDING: 0,
    SYNCING: 0,
    RETRY_WAIT: 0,
    SYNCED: 0,
    FAILED: 0,
    CANCELLED: 0,
  };
  for (const row of (rows || []) as any[]) {
    const status = toText((row as any).status).toUpperCase();
    stats[status] = Number((row as any).count || 0);
  }

  const oldest = await knex(TABLE)
    .whereIn('status', ['PENDING', 'RETRY_WAIT', 'SYNCING'])
    .orderBy('created_at', 'asc')
    .first();
  const oldestRetryWait = await knex(TABLE)
    .where({ status: 'RETRY_WAIT' })
    .orderBy('updated_at', 'asc')
    .first();
  const latestSynced = await knex(TABLE)
    .where({ status: 'SYNCED' })
    .orderBy('completed_at', 'desc')
    .first();

  const oldestAgeSeconds = oldest?.created_at
    ? Math.max(0, Math.floor((Date.now() - new Date(oldest.created_at).getTime()) / 1000))
    : null;
  const oldestRetryWaitAgeSeconds = oldestRetryWait?.updated_at
    ? Math.max(0, Math.floor((Date.now() - new Date(oldestRetryWait.updated_at).getTime()) / 1000))
    : null;
  const syncingLeasesExpired = await knex(TABLE)
    .where({ status: 'SYNCING' })
    .andWhere((builder: any) => builder.whereNull('lease_expires_at').orWhere('lease_expires_at', '<=', new Date()))
    .count('id as count')
    .first();

  return {
    counts: stats,
    oldestPendingAgeSeconds: oldestAgeSeconds,
    oldestPendingCreatedAt: oldest?.created_at || null,
    oldestRetryWaitAgeSeconds,
    lastSyncedAt: latestSynced?.completed_at || null,
    lastSuccessfulSyncAt: latestSynced?.completed_at || null,
    expiredSyncingLeases: Number((syncingLeasesExpired as any)?.count || 0),
    workerPaused,
  };
}

