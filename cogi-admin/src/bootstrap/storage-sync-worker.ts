import os from 'node:os';
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSharedS3Client } from '../services/storage-s3-client-manager';
import { runWithStorageScheduler } from '../services/storage-s3-scheduler';
import { applyS3UploadBandwidthLimit, buildStorageResourceGroupKey, disposeS3TransferBody, getStorageBandwidthLimiterSnapshot } from '../services/storage-bandwidth-limiter';
import { createPendingReadStream, openPendingFileReadStream, readPendingFileBuffer, deletePendingFile } from '../services/storage-pending';
import { writeStorageCache } from '../services/storage-cache';
import { getStorageRuntimeConfig } from '../services/storage-runtime-config';
import {
  claimNextStorageSyncJob,
  heartbeatStorageSyncJob,
  markStorageSyncJobFailed,
  markStorageSyncJobSynced,
  reportStorageSyncWorkerError,
  reportStorageSyncWorkerControl,
  reportStorageSyncWorkerRecovery,
  reportStorageSyncWorkerStarted,
  reportStorageSyncWorkerStopped,
  reportStorageSyncWorkerTick,
  recoverExpiredStorageSyncLeases,
  resolveStorageSyncRunnerId,
  getStorageSyncWorkerState,
} from '../services/storage-sync-queue';
import { readS3ConfigFromStorage, readStorageConfigMaxFileSizeBytes, resolveCredentialFromAlias } from '../services/storage-service';

const TENANT_STORAGE_UID = 'api::tenant-storage.tenant-storage';
const FILE_ASSET_UID = 'api::file-asset.file-asset';
const DEFAULT_INTERVAL_SECONDS = 3;
const DEFAULT_MAX_CONCURRENCY = 1;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_JOB_TIMEOUT_MS = 120_000;
const TIMEOUT_HEADROOM_MS = 30_000;
const TIMEOUT_MIN_MS = 60_000;

type WorkerState = {
  timer: NodeJS.Timeout | null;
  running: boolean;
  stopping: boolean;
  inTick: boolean;
  runnerId: string;
  active: Map<number, Promise<void>>;
};

const state: WorkerState = {
  timer: null,
  running: false,
  stopping: false,
  inTick: false,
  runnerId: '',
  active: new Map(),
};

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toPositiveInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readUpstreamHttpStatus(value: any): number | null {
  const status = Number(value?.$metadata?.httpStatusCode || value?.status || value?.statusCode || 0);
  return Number.isFinite(status) && status > 0 ? status : null;
}

function readUpstreamRequestId(value: any): string | null {
  const requestId = toText(value?.$metadata?.requestId || value?.requestId || '');
  return requestId || null;
}

function readLimiterAttemptSnapshot(resourceGroupKey: string) {
  const snapshot = getStorageBandwidthLimiterSnapshot();
  const group = (snapshot.groups || []).find((item: any) => toText(item?.resourceGroupKey) === resourceGroupKey) || null;
  return {
    activeUploadStreams: Number(snapshot.activeUploadStreams || 0),
    uploadedBytes: Number(group?.uploadedBytes || 0),
  };
}

function resolveConfig() {
  const runtimeConfig = getStorageRuntimeConfig();
  const desiredEnabled = runtimeConfig.syncWorkerEnabled !== false;
  const forceDisabled = runtimeConfig.syncWorkerForceDisabled === true;
  const enabled = desiredEnabled && !forceDisabled;
  return {
    desiredEnabled,
    forceDisabled,
    enabled,
    intervalMs: toPositiveInt(process.env.STORAGE_SYNC_WORKER_INTERVAL_SECONDS, DEFAULT_INTERVAL_SECONDS) * 1000,
    maxConcurrency: Math.max(1, toPositiveInt(process.env.STORAGE_SYNC_WORKER_MAX_CONCURRENCY, DEFAULT_MAX_CONCURRENCY)),
    maxAttempts: Math.max(1, toPositiveInt(process.env.STORAGE_S3_MAX_ATTEMPTS, DEFAULT_MAX_ATTEMPTS)),
    jobTimeoutMs: Math.max(10_000, toPositiveInt(process.env.STORAGE_SYNC_WORKER_JOB_TIMEOUT_MS, DEFAULT_JOB_TIMEOUT_MS)),
    runnerId: resolveStorageSyncRunnerId() || `${os.hostname()}:${process.pid}`,
  };
}

export function resolveStorageSyncJobTimeoutMs(input: {
  configuredTimeoutMs: number;
  fileSizeBytes: number;
}) {
  const configuredTimeoutMs = Math.max(10_000, Number(input.configuredTimeoutMs || DEFAULT_JOB_TIMEOUT_MS));
  const fileSizeBytes = Math.max(0, Number(input.fileSizeBytes || 0));
  if (fileSizeBytes <= 0) return configuredTimeoutMs;

  const runtimeConfig = getStorageRuntimeConfig();
  const adaptiveMinUploadBps = Math.max(1, Number(runtimeConfig.s3AdaptiveMinUploadBytesPerSecond || 1));
  const transferSeconds = Math.ceil(fileSizeBytes / adaptiveMinUploadBps);
  const adaptiveTimeoutMs = (transferSeconds * 1000) + TIMEOUT_HEADROOM_MS;
  return Math.max(configuredTimeoutMs, adaptiveTimeoutMs, TIMEOUT_MIN_MS);
}

async function writeReadCacheAfterSync(input: {
  fileAsset: any;
  storageConfig: any;
  bucket: string;
  objectKey: string;
  payload: Buffer;
  objectVersion: string | null;
}) {
  try {
    const tenantIdentity = toText(input.fileAsset?.tenant?.code || input.fileAsset?.tenant?.id || input.fileAsset?.tenant || '');
    const providerIdentity = toText(input.storageConfig?.id || input.fileAsset?.storageConfig?.id || input.fileAsset?.storageConfig || 's3');
    const objectVersion = toText(input.fileAsset?.checksum || input.objectVersion || input.fileAsset?.updatedAt || '') || 'v0';

    await writeStorageCache({
      tenantIdentity,
      providerIdentity,
      bucket: toText(input.bucket),
      objectKey: toText(input.objectKey),
      objectVersion,
    }, input.payload);
  } catch {
    // cache warmup is best-effort
  }
}

async function sendWithTimeout<T>(params: {
  timeoutMs: number;
  run: (abortSignal: AbortSignal) => Promise<T>;
}) {
  const controller = new AbortController();
  const timeoutMs = Math.max(1, params.timeoutMs);
  const runPromise = params.run(controller.signal);
  // Always attach a handler to prevent unhandled rejections when timeout wins the race.
  runPromise.catch(() => undefined);
  let timeoutHandle: NodeJS.Timeout | null = null;
  const timeoutPromise = new Promise<T>((_resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error('Storage sync job timed out'), {
        code: 'STORAGE_SYNC_JOB_TIMEOUT',
        status: 504,
      }));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      runPromise,
      timeoutPromise,
    ]);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

async function checkRemoteObjectBeforeUpload(input: {
  client: any;
  bucket: string;
  objectKey: string;
  fileSize: number;
  checksum: string;
  tenantCode: string;
  syncJobId: number | null;
  fileAssetId: number | null;
  sourceModule: string;
  timeoutMs: number;
}) {
  const isExpectedHeadNotFound = (error: any) => {
    const status = Number(error?.$metadata?.httpStatusCode || error?.status || error?.statusCode || 0);
    const code = toText(error?.code || error?.Code || error?.name).toLowerCase();
    return status === 404 || code.includes('notfound') || code.includes('no_such_key') || code.includes('nosuchkey');
  };

  try {
    const response = await sendWithTimeout<any>({
      timeoutMs: input.timeoutMs,
      run: (abortSignal) => runWithStorageScheduler({
        operation: 'HEAD',
        queue: 'background',
        tenantCode: input.tenantCode,
        syncJobId: input.syncJobId,
        fileAssetId: input.fileAssetId,
        sourceModule: input.sourceModule,
        signal: abortSignal,
        run: async () => {
          try {
            return await input.client.send(new HeadObjectCommand({
              Bucket: input.bucket,
              Key: input.objectKey,
            }), { abortSignal });
          } catch (error: any) {
            if (isExpectedHeadNotFound(error)) {
              return { __cogiExpectedNotFound: true };
            }
            throw error;
          }
        },
      }),
    });
    if (response?.__cogiExpectedNotFound) {
      return {
        exists: false,
        safeToReuse: false,
        objectVersion: null,
      };
    }

    const remoteSize = Number((response as any)?.ContentLength || 0);
    const remoteChecksum = toText((response as any)?.Metadata?.['cogi-checksum'] || (response as any)?.Metadata?.['checksum']);
    const sizeMatches = Number.isFinite(remoteSize) && remoteSize === Math.max(0, Number(input.fileSize || 0));
    const checksumMatches = remoteChecksum && remoteChecksum === toText(input.checksum);
    if (checksumMatches || sizeMatches) {
      return {
        exists: true,
        safeToReuse: true,
        objectVersion: toText((response as any)?.ETag || '') || null,
      };
    }

    return {
      exists: true,
      safeToReuse: false,
      objectVersion: toText((response as any)?.ETag || '') || null,
    };
  } catch (error: any) {
    const status = Number(error?.$metadata?.httpStatusCode || error?.status || error?.statusCode || 0);
    const code = toText(error?.code || error?.name).toLowerCase();
    if (status === 404 || code.includes('notfound') || code.includes('no_such_key')) {
      return {
        exists: false,
        safeToReuse: false,
        objectVersion: null,
      };
    }
    throw error;
  }
}

async function loadStorageContext(job: any) {
  const fileAsset = await strapi.db.query(FILE_ASSET_UID).findOne({
    where: { id: Number(job.file_asset_id || 0) },
    populate: {
      storageConfig: true,
      tenant: { select: ['id', 'code'] },
    },
  });
  if (!fileAsset?.id) {
    throw Object.assign(new Error('File asset not found for sync job'), { code: 'FILE_ASSET_NOT_FOUND', status: 404 });
  }
  const storageConfig = fileAsset.storageConfig?.id
    ? fileAsset.storageConfig
    : await strapi.db.query(TENANT_STORAGE_UID).findOne({
      where: {
        tenant: { id: { $eq: Number(fileAsset?.tenant?.id || fileAsset?.tenant || 0) } },
      },
      orderBy: [{ isDefault: 'desc' }, { id: 'asc' }],
    });

  if (!storageConfig?.id) {
    throw Object.assign(new Error('Storage config not found for sync job'), { code: 'STORAGE_CONFIG_NOT_FOUND', status: 404 });
  }

  return { fileAsset, storageConfig };
}

async function processJob(job: any, runnerId: string, maxAttempts: number, jobTimeoutMs: number) {
  const heartbeat = setInterval(() => {
    void heartbeatStorageSyncJob(Number(job.id), runnerId);
  }, 20_000);

  try {
    const { fileAsset, storageConfig } = await loadStorageContext(job);
    if (toText(fileAsset?.status).toUpperCase() === 'DELETED') {
      await markStorageSyncJobSynced({ jobId: Number(job.id), runnerId, objectVersion: toText(fileAsset?.storageObjectVersion || '') || null });
      return;
    }

    const settings = readS3ConfigFromStorage(storageConfig);
    const endpoint = toText(settings.endpoint);
    const region = toText(settings.region);
    const bucket = toText(settings.bucket);
    const credentialRef = toText(settings.credentialRef);
    if (!endpoint || !region || !bucket || !credentialRef) {
      throw Object.assign(new Error('S3 settings are incomplete for write-back sync'), { code: 'S3_SETTINGS_INCOMPLETE', status: 400 });
    }

    const pendingRelativePath = toText(job.pending_relative_path);
    const pendingDescriptor = await createPendingReadStream(pendingRelativePath);
    const effectiveFileSize = Math.max(Number(job?.file_size || 0), Number(pendingDescriptor?.size || 0));
    const maxFileSizeBytes = readStorageConfigMaxFileSizeBytes(storageConfig);
    if (maxFileSizeBytes && effectiveFileSize > maxFileSizeBytes) {
      throw Object.assign(new Error(`Sync job file size exceeds storage config limit (${maxFileSizeBytes} bytes)`), {
        code: 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED',
        status: 413,
        maxFileSizeBytes,
        fileSizeBytes: effectiveFileSize,
      });
    }
    const effectiveJobTimeoutMs = resolveStorageSyncJobTimeoutMs({
      configuredTimeoutMs: jobTimeoutMs,
      fileSizeBytes: effectiveFileSize,
    });
    const credentials = resolveCredentialFromAlias(credentialRef);
    const client = getSharedS3Client({
      identity: {
        endpoint,
        region,
        forcePathStyle: Boolean(settings.forcePathStyle),
        credentialRef,
      },
      credentials,
    });

    const tenantCode = toText(fileAsset?.tenant?.code || fileAsset?.tenant || '');
    const sourceModule = toText(fileAsset?.moduleKey) || 'storage-write-back';
    const objectKey = toText(job.object_key);
    const resourceGroupKey = buildStorageResourceGroupKey({
      endpoint,
      region,
      bucket,
      credentialRef,
    });

    const remoteCheck = await checkRemoteObjectBeforeUpload({
      client,
      bucket,
      objectKey,
      fileSize: Number(job.file_size || pendingDescriptor.size || 0),
      checksum: toText(job.checksum || fileAsset?.checksum || ''),
      tenantCode,
      syncJobId: Number(job.id || 0) || null,
      fileAssetId: fileAsset?.id,
      sourceModule,
      timeoutMs: effectiveJobTimeoutMs,
    });

    if (remoteCheck.safeToReuse) {
      const synced = await markStorageSyncJobSynced({
        jobId: Number(job.id),
        runnerId,
        objectVersion: remoteCheck.objectVersion,
      });
      if (!synced) return;
      await writeReadCacheAfterSync({
        fileAsset,
        storageConfig,
        bucket,
        objectKey,
        payload: await readPendingFileBuffer(pendingRelativePath),
        objectVersion: remoteCheck.objectVersion,
      });
      await deletePendingFile(pendingRelativePath);
      return;
    }

    const response = await sendWithTimeout<any>({
      timeoutMs: effectiveJobTimeoutMs,
      run: (abortSignal) => runWithStorageScheduler({
        operation: 'PUT',
        queue: 'background',
        tenantCode,
        syncJobId: toText(job?.id || '') || null,
        fileAssetId: fileAsset?.id,
        sourceModule,
        signal: abortSignal,
        run: async () => {
          const pendingFile = await openPendingFileReadStream(pendingRelativePath);
          const attemptStartedAt = Date.now();
          const beforeLimiter = readLimiterAttemptSnapshot(resourceGroupKey);
          const metadataKeys = ['cogi-checksum', 'cogi-file-size'];
          strapi.log.info('[storage.writeback.put-attempt] start', {
            schedulerAttemptStartedAt: new Date(attemptStartedAt).toISOString(),
            syncJobId: Number(job?.id || 0) || null,
            fileAssetId: Number(fileAsset?.id || 0) || null,
            jobStorageConfigId: Number(job?.storage_config_id || 0) || null,
            effectiveStorageConfigId: Number(storageConfig?.id || 0) || null,
            endpoint,
            region,
            bucket,
            credentialRef,
            objectKey,
            bodyKind: 'file-read-stream+bandwidth-limiter',
            contentLength: Number(pendingFile.size || 0),
            contentType: toText(fileAsset?.mimeType) || 'application/octet-stream',
            metadataKeys,
            activeUploadStreamsBefore: beforeLimiter.activeUploadStreams,
            uploadedBytesBefore: beforeLimiter.uploadedBytes,
          });
          const limitedBody = applyS3UploadBandwidthLimit({
            body: pendingFile.stream,
            resourceGroupKey,
            signal: abortSignal,
          });
          try {
            const response = await client.send(new PutObjectCommand({
              Bucket: bucket,
              Key: objectKey,
              Body: limitedBody,
              ContentLength: Number(pendingFile.size || 0),
              ContentType: toText(fileAsset?.mimeType) || 'application/octet-stream',
              Metadata: {
                'cogi-checksum': toText(job.checksum || fileAsset?.checksum || ''),
                'cogi-file-size': String(Number(job.file_size || pendingFile.size || 0)),
              },
            }), { abortSignal });
            const afterLimiter = readLimiterAttemptSnapshot(resourceGroupKey);
            strapi.log.info('[storage.writeback.put-attempt] success', {
              syncJobId: Number(job?.id || 0) || null,
              fileAssetId: Number(fileAsset?.id || 0) || null,
              jobStorageConfigId: Number(job?.storage_config_id || 0) || null,
              effectiveStorageConfigId: Number(storageConfig?.id || 0) || null,
              objectKey,
              httpStatus: readUpstreamHttpStatus(response),
              upstreamErrorCode: null,
              upstreamRequestId: readUpstreamRequestId(response),
              durationMs: Math.max(0, Date.now() - attemptStartedAt),
              bytesConsumedAttempt: Math.max(0, afterLimiter.uploadedBytes - beforeLimiter.uploadedBytes),
              activeUploadStreamsBefore: beforeLimiter.activeUploadStreams,
              activeUploadStreamsAfter: afterLimiter.activeUploadStreams,
            });
            return response;
          } catch (error: any) {
            const afterLimiter = readLimiterAttemptSnapshot(resourceGroupKey);
            strapi.log.warn('[storage.writeback.put-attempt] failed', {
              syncJobId: Number(job?.id || 0) || null,
              fileAssetId: Number(fileAsset?.id || 0) || null,
              jobStorageConfigId: Number(job?.storage_config_id || 0) || null,
              effectiveStorageConfigId: Number(storageConfig?.id || 0) || null,
              objectKey,
              httpStatus: readUpstreamHttpStatus(error),
              upstreamErrorCode: toText(error?.Code || error?.code || error?.name || '') || null,
              upstreamRequestId: readUpstreamRequestId(error),
              durationMs: Math.max(0, Date.now() - attemptStartedAt),
              bytesConsumedAttempt: Math.max(0, afterLimiter.uploadedBytes - beforeLimiter.uploadedBytes),
              activeUploadStreamsBefore: beforeLimiter.activeUploadStreams,
              activeUploadStreamsAfter: afterLimiter.activeUploadStreams,
            });
            throw error;
          } finally {
            disposeS3TransferBody(limitedBody);
            disposeS3TransferBody(pendingFile.stream);
          }
        },
      }),
    });

    const synced = await markStorageSyncJobSynced({
      jobId: Number(job.id),
      runnerId,
      objectVersion: toText((response as any)?.ETag || '') || null,
    });
    if (!synced) return;
    await writeReadCacheAfterSync({
      fileAsset,
      storageConfig,
      bucket,
      objectKey,
      payload: await readPendingFileBuffer(pendingRelativePath),
      objectVersion: toText((response as any)?.ETag || '') || null,
    });
    await deletePendingFile(pendingRelativePath);
  } catch (error) {
    try {
      await markStorageSyncJobFailed({
        jobId: Number(job.id),
        runnerId,
        error,
        maxAttempts,
      });
    } catch (markError) {
      strapi.log.error('[storage-sync-worker] mark failed error', markError);
      reportStorageSyncWorkerError(markError);
    }
  } finally {
    clearInterval(heartbeat);
  }
}

function finalizeStoppedIfIdle() {
  if (!state.stopping) return;
  if (state.inTick) return;
  if (state.active.size > 0) return;
  state.running = false;
  reportStorageSyncWorkerStopped();
}

async function tickWorker() {
  const config = resolveConfig();
  if (!config.enabled) {
    state.stopping = true;
    clearTimer();
    finalizeStoppedIfIdle();
    return;
  }
  if (state.stopping || state.inTick) return;
  if (getStorageSyncWorkerState().paused) return;
  state.inTick = true;
  try {
    const recovery = await recoverExpiredStorageSyncLeases();
    if (recovery.recovered > 0) {
      reportStorageSyncWorkerRecovery({ recovered: recovery.recovered });
      strapi.log.info('[storage-sync-worker] recovered expired leases', {
        recovered: recovery.recovered,
        jobIds: recovery.jobIds,
      });
    }

    while (!state.stopping && state.active.size < config.maxConcurrency) {
      const job = await claimNextStorageSyncJob({ runnerId: config.runnerId });
      if (!job?.id) break;
      const promise = processJob(job, config.runnerId, config.maxAttempts, config.jobTimeoutMs)
        .catch((error) => {
          reportStorageSyncWorkerError(error);
          strapi.log.error('[storage-sync-worker] process job failed', error);
        })
        .finally(() => {
          state.active.delete(Number(job.id));
          finalizeStoppedIfIdle();
        });
      state.active.set(Number(job.id), promise);
    }
    reportStorageSyncWorkerTick({
      ok: true,
      intervalMs: config.intervalMs,
      busy: state.inTick || state.active.size > 0,
    });
  } catch (error) {
    reportStorageSyncWorkerError(error);
    strapi.log.error('[storage-sync-worker] tick failed', error);
    reportStorageSyncWorkerTick({
      ok: false,
      intervalMs: config.intervalMs,
      busy: state.inTick || state.active.size > 0,
    });
  } finally {
    state.inTick = false;
    finalizeStoppedIfIdle();
  }
}

function clearTimer() {
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
}

export async function startStorageSyncWorker(strapiRef: any) {
  const config = resolveConfig();
  reportStorageSyncWorkerControl({
    desiredEnabled: config.desiredEnabled,
    forceDisabled: config.forceDisabled,
    enabled: config.enabled,
    pauseRequested: !config.enabled,
  });
  reportStorageSyncWorkerStarted({
    enabled: config.enabled,
    running: false,
    instanceId: config.runnerId,
    pid: process.pid,
    intervalMs: config.intervalMs,
  });
  if (!config.enabled) {
    strapiRef.log.info('[storage-sync-worker] disabled');
    return;
  }
  if (state.running) return;
  state.runnerId = config.runnerId;
  state.running = true;
  state.stopping = false;
  reportStorageSyncWorkerStarted({
    enabled: true,
    running: true,
    instanceId: config.runnerId,
    pid: process.pid,
    intervalMs: config.intervalMs,
  });
  strapiRef.log.info(`[storage-sync-worker] started interval=${config.intervalMs}ms concurrency=${config.maxConcurrency} runnerId=${config.runnerId}`);
  state.timer = setInterval(() => {
    void tickWorker();
  }, config.intervalMs);
  await tickWorker();
}

export async function stopStorageSyncWorker(strapiRef: any) {
  state.stopping = true;
  clearTimer();
  await Promise.allSettled(Array.from(state.active.values()));
  state.active.clear();
  state.running = false;
  reportStorageSyncWorkerStopped();
  strapiRef.log.info('[storage-sync-worker] stopped');
}

export async function reconcileStorageSyncWorkerRuntime(strapiRef?: any) {
  const logger = strapiRef;
  const config = resolveConfig();
  reportStorageSyncWorkerControl({
    desiredEnabled: config.desiredEnabled,
    forceDisabled: config.forceDisabled,
    enabled: config.enabled,
    pauseRequested: !config.enabled,
  });

  if (!config.enabled) {
    state.stopping = true;
    clearTimer();
    finalizeStoppedIfIdle();
    if (!state.running) {
      logger?.log?.info?.('[storage-sync-worker] control state disabled');
    } else {
      logger?.log?.info?.('[storage-sync-worker] pausing worker (draining active jobs)');
    }
    return;
  }

  state.stopping = false;
  if (state.running) {
    if (!state.timer) {
      clearTimer();
      state.timer = setInterval(() => {
        void tickWorker();
      }, config.intervalMs);
    }
    return;
  }

  state.runnerId = config.runnerId;
  state.running = true;
  reportStorageSyncWorkerStarted({
    enabled: true,
    running: true,
    instanceId: config.runnerId,
    pid: process.pid,
    intervalMs: config.intervalMs,
  });
  logger?.log?.info?.(`[storage-sync-worker] resumed interval=${config.intervalMs}ms concurrency=${config.maxConcurrency} runnerId=${config.runnerId}`);
  clearTimer();
  state.timer = setInterval(() => {
    void tickWorker();
  }, config.intervalMs);
  await tickWorker();
}

