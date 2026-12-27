const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const http = require('node:http');
const crypto = require('node:crypto');
const ts = require('typescript');

function loadTsModule(filePath, stubs = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filePath,
  }).outputText;

  const module = { exports: {} };
  const localRequire = (request) => {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return require(request);
  };
  const wrapper = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  wrapper(localRequire, module, module.exports, filePath, path.dirname(filePath));
  return module.exports;
}

const servicesDir = path.join(__dirname, '..', 'src', 'services');

test('storage log sanitizer masks sensitive tokens', async () => {
  const modulePath = path.join(servicesDir, 'storage-log-sanitizer.ts');
  const { sanitizeStorageLogValue } = loadTsModule(modulePath);
  const sanitized = sanitizeStorageLogValue({
    url: '/api/storage/files/1/download?jwt=abc123&token=def456',
    headers: {
      Authorization: 'Bearer hello-world',
    },
    credentialRef: 'VIETTEL_OBJECT_STORAGE',
  });
  const text = JSON.stringify(sanitized);
  assert.equal(text.includes('abc123'), false);
  assert.equal(text.includes('def456'), false);
  assert.equal(text.includes('hello-world'), false);
  assert.equal(text.includes('[redacted]'), true);
});

test('storage cache write/read/invalidate lifecycle', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cogi-storage-cache-test-'));
  process.env.STORAGE_CACHE_ENABLED = 'true';
  process.env.STORAGE_CACHE_DIR = cacheDir;
  process.env.STORAGE_CACHE_MAX_BYTES = String(1024 * 1024);
  process.env.STORAGE_CACHE_HIGH_WATERMARK = String(900 * 1024);
  process.env.STORAGE_CACHE_LOW_WATERMARK = String(800 * 1024);
  process.env.STORAGE_CACHE_TTL_SECONDS = '60';
  process.env.STORAGE_CACHE_MIN_FREE_BYTES = '1';
  process.env.STORAGE_CACHE_MAX_OBJECT_BYTES = String(256 * 1024);

  const runtimeConfigPath = path.join(servicesDir, 'storage-runtime-config.ts');
  const cachePath = path.join(servicesDir, 'storage-cache.ts');
  const runtimeModule = loadTsModule(runtimeConfigPath);
  runtimeModule.getStorageRuntimeConfig();
  const cacheModule = loadTsModule(cachePath, {
    './storage-runtime-config': runtimeModule,
  });

  const identity = {
    tenantIdentity: 'tenant-a',
    providerIdentity: 's3-1',
    bucket: 'bucket',
    objectKey: 'tenants/tenant-a/a.png',
    objectVersion: 'v1',
  };
  const payload = Buffer.from('hello-storage-cache');
  const cachePathWritten = await cacheModule.writeStorageCache(identity, payload);
  assert.ok(cachePathWritten);

  const hit = await cacheModule.readStorageCache(identity);
  assert.equal(hit.hit, true);
  const readBack = await cacheModule.readStorageCacheBuffer(hit.path);
  assert.equal(readBack.toString('utf8'), payload.toString('utf8'));

  const invalidated = await cacheModule.invalidateStorageCache(identity);
  assert.equal(invalidated, true);
  const miss = await cacheModule.readStorageCache(identity);
  assert.equal(miss.hit, false);
});

test('storage runtime config validation rejects invalid watermarks', async () => {
  process.env.STORAGE_CACHE_MAX_BYTES = '1000';
  process.env.STORAGE_CACHE_HIGH_WATERMARK = '900';
  process.env.STORAGE_CACHE_LOW_WATERMARK = '950';
  process.env.STORAGE_S3_MAX_CONCURRENCY = '2';
  process.env.STORAGE_S3_BACKGROUND_CONCURRENCY = '3';

  const runtimeConfigPath = path.join(servicesDir, 'storage-runtime-config.ts');
  const runtimeModule = loadTsModule(runtimeConfigPath);
  assert.throws(() => runtimeModule.validateStorageRuntimeConfig(), /Invalid storage runtime config/);
});

test('pending storage snapshot reports real usage bytes', async () => {
  const pendingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cogi-storage-pending-test-'));
  process.env.STORAGE_PENDING_DIR = pendingDir;
  process.env.STORAGE_PENDING_MAX_BYTES = String(1024 * 1024);
  process.env.STORAGE_PENDING_WARNING_BYTES = String(800 * 1024);
  process.env.STORAGE_PENDING_MIN_FREE_BYTES = '1';

  const pendingPath = path.join(servicesDir, 'storage-pending.ts');
  const pendingModule = loadTsModule(pendingPath);
  const payload = Buffer.from('pending-storage-payload');
  const writeResult = await pendingModule.writePendingFile({
    tenantCode: 'tenant-a',
    objectKey: 'tenants/tenant-a/module/file.bin',
    checksum: '',
    buffer: payload,
  });
  assert.ok(String(writeResult.pendingRelativePath || '').length > 0);

  const snapshot = await pendingModule.getPendingStorageSnapshot();
  assert.ok(Number(snapshot.sizeBytes || 0) >= payload.length);
  assert.equal(Number(snapshot.fileCount || 0) >= 1, true);
});

test('storage sync lease expiration helper flags expired leases', async () => {
  const queuePath = path.join(servicesDir, 'storage-sync-queue.ts');
  const queueModule = loadTsModule(queuePath, {
    './storage-error-taxonomy': {
      classifyStorageError: () => 'UNKNOWN',
    },
  });

  const now = new Date('2026-01-01T10:00:00.000Z');
  assert.equal(queueModule.isStorageSyncLeaseExpired({ lease_expires_at: '2026-01-01T09:59:59.000Z' }, now), true);
  assert.equal(queueModule.isStorageSyncLeaseExpired({ lease_expires_at: '2026-01-01T10:00:30.000Z' }, now), false);
  assert.equal(queueModule.isStorageSyncLeaseExpired({ lease_expires_at: null }, now), true);
});

test('storage sync attempt consumption skips scheduler gate errors', async () => {
  const queuePath = path.join(servicesDir, 'storage-sync-queue.ts');
  const queueModule = loadTsModule(queuePath, {
    './storage-error-taxonomy': {
      classifyStorageError: () => 'UNKNOWN',
    },
  });

  assert.equal(queueModule.shouldConsumeStorageSyncAttempt({ code: 'STORAGE_CIRCUIT_OPEN' }), false);
  assert.equal(queueModule.shouldConsumeStorageSyncAttempt({ code: 'STORAGE_HALF_OPEN_BACKGROUND' }), false);
  assert.equal(queueModule.shouldConsumeStorageSyncAttempt({ code: 'STORAGE_QUEUE_TIMEOUT' }), false);
  assert.equal(queueModule.shouldConsumeStorageSyncAttempt({ code: 'STORAGE_QUEUE_FULL' }), false);
  assert.equal(queueModule.shouldConsumeStorageSyncAttempt({ code: 'STORAGE_SYNC_JOB_TIMEOUT' }), true);
  assert.equal(queueModule.shouldConsumeStorageSyncAttempt({ code: 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED' }), true);
  assert.equal(queueModule.shouldConsumeStorageSyncAttempt({ code: 'SlowDown' }), true);
});

test('storage error taxonomy classifies file-size limit error', async () => {
  const modulePath = path.join(servicesDir, 'storage-error-taxonomy.ts');
  const taxonomy = loadTsModule(modulePath, {
    './storage-log-sanitizer': {
      sanitizeStorageLogValue: (value) => value,
    },
  });
  assert.equal(taxonomy.classifyStorageError({ code: 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED', status: 413 }), 'FILE_SIZE_LIMIT_EXCEEDED');
});

test('storage upload rejects files larger than storage config max size', async () => {
  const servicePath = path.join(servicesDir, 'storage-service.ts');
  const tempFile = path.join(os.tmpdir(), `cogi-storage-limit-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`);
  const oversizedPayload = Buffer.alloc(10_000_001, 7);
  fs.writeFileSync(tempFile, oversizedPayload);

  const previousStrapi = global.strapi;
  let fileAssetFindCalled = false;
  global.strapi = {
    db: {
      query: (uid) => {
        if (uid === 'api::tenant-storage.tenant-storage') {
          return {
            findOne: async () => ({
              id: 11,
              provider: 'local',
              storageMode: 'LOCAL',
              maxFileSizeBytes: '10000000',
              tenant: { id: 9, code: 'vkl' },
            }),
            findMany: async () => [],
          };
        }
        if (uid === 'api::file-asset.file-asset') {
          return {
            findOne: async () => {
              fileAssetFindCalled = true;
              return null;
            },
            create: async () => {
              throw new Error('must not create file asset for oversized payload');
            },
          };
        }
        return {
          findOne: async () => null,
          findMany: async () => [],
        };
      },
    },
  };

  const module = loadTsModule(servicePath, {
    '@aws-sdk/client-s3': {
      GetObjectCommand: class GetObjectCommand {},
      PutObjectCommand: class PutObjectCommand {},
      HeadBucketCommand: class HeadBucketCommand {},
      HeadObjectCommand: class HeadObjectCommand {},
      DeleteObjectCommand: class DeleteObjectCommand {},
    },
    '@aws-sdk/s3-request-presigner': {
      getSignedUrl: async () => '',
    },
    './storage-s3-client-manager': {
      getSharedS3Client: () => ({ send: async () => ({}) }),
    },
    './storage-s3-scheduler': {
      runWithStorageScheduler: async (options) => options.run(),
    },
    './storage-pending': {
      writePendingFile: async () => {
        throw new Error('must not write pending payload for oversized payload');
      },
    },
    './storage-sync-queue': {
      enqueueStorageSyncJob: async () => {
        throw new Error('must not enqueue sync job for oversized payload');
      },
    },
    './storage-bandwidth-limiter': {
      applyS3DownloadBandwidthLimit: ({ body }) => body,
      applyS3UploadBandwidthLimit: ({ body }) => body,
      buildStorageResourceGroupKey: () => 'test',
      disposeS3TransferBody: () => undefined,
    },
    '../utils/tenant-scope': {
      extractRelationRef: (value) => value,
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
  });

  try {
    await assert.rejects(() => module.uploadLocalFile({
      tenant: { id: 9, code: 'vkl', storageDefaultConfigId: 11 },
      file: {
        filepath: tempFile,
        originalFilename: 'oversized.bin',
        mimetype: 'application/octet-stream',
        size: oversizedPayload.length,
      },
      moduleKey: 'community',
    }), (error) => {
      assert.equal(error?.code, 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED');
      assert.equal(Number(error?.status || 0), 413);
      assert.equal(Number(error?.maxFileSizeBytes || 0), 10_000_000);
      return true;
    });
    assert.equal(fileAssetFindCalled, false);
  } finally {
    global.strapi = previousStrapi;
    try {
      fs.unlinkSync(tempFile);
    } catch {
      // ignore
    }
  }
});

test('storage upload accepts file size equal to storage config max size', async () => {
  const servicePath = path.join(servicesDir, 'storage-service.ts');
  const tempFile = path.join(os.tmpdir(), `cogi-storage-limit-equal-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`);
  const payload = Buffer.alloc(3, 5);
  fs.writeFileSync(tempFile, payload);

  const previousStrapi = global.strapi;
  let createdFileAsset = null;
  global.strapi = {
    db: {
      query: (uid) => {
        if (uid === 'api::tenant-storage.tenant-storage') {
          return {
            findOne: async () => ({
              id: 11,
              provider: 'local',
              storageMode: 'LOCAL',
              maxFileSizeBytes: '3',
              tenant: { id: 9, code: 'vkl' },
            }),
            findMany: async () => [],
          };
        }
        if (uid === 'api::file-asset.file-asset') {
          return {
            findOne: async () => null,
            create: async (input) => {
              createdFileAsset = input?.data || null;
              return { id: 123, ...(input?.data || {}) };
            },
          };
        }
        return {
          findOne: async () => null,
          findMany: async () => [],
        };
      },
    },
  };

  const module = loadTsModule(servicePath, {
    '@aws-sdk/client-s3': {
      GetObjectCommand: class GetObjectCommand {},
      PutObjectCommand: class PutObjectCommand {},
      HeadBucketCommand: class HeadBucketCommand {},
      HeadObjectCommand: class HeadObjectCommand {},
      DeleteObjectCommand: class DeleteObjectCommand {},
    },
    '@aws-sdk/s3-request-presigner': {
      getSignedUrl: async () => '',
    },
    './storage-s3-client-manager': {
      getSharedS3Client: () => ({ send: async () => ({}) }),
    },
    './storage-s3-scheduler': {
      runWithStorageScheduler: async (options) => options.run(),
    },
    './storage-pending': {
      writePendingFile: async () => {
        throw new Error('must not write pending payload for local provider');
      },
    },
    './storage-sync-queue': {
      enqueueStorageSyncJob: async () => {
        throw new Error('must not enqueue sync job for local provider');
      },
    },
    './storage-bandwidth-limiter': {
      applyS3DownloadBandwidthLimit: ({ body }) => body,
      applyS3UploadBandwidthLimit: ({ body }) => body,
      buildStorageResourceGroupKey: () => 'test',
      disposeS3TransferBody: () => undefined,
    },
    '../utils/tenant-scope': {
      extractRelationRef: (value) => value,
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
  });

  try {
    const uploaded = await module.uploadLocalFile({
      tenant: { id: 9, code: 'vkl', storageDefaultConfigId: 11 },
      file: {
        filepath: tempFile,
        originalFilename: 'equal.bin',
        mimetype: 'application/octet-stream',
        size: payload.length,
      },
      moduleKey: 'community',
    });
    assert.equal(Number(uploaded?.id || 0), 123);
    assert.equal(String(createdFileAsset?.size || ''), String(payload.length));
  } finally {
    global.strapi = previousStrapi;
    try {
      fs.unlinkSync(tempFile);
    } catch {
      // ignore
    }
  }
});

test('non-consuming retry backoff honors circuit cooldown window', async () => {
  process.env.STORAGE_CIRCUIT_BREAKER_COOLDOWN_SECONDS = '30';
  const queuePath = path.join(servicesDir, 'storage-sync-queue.ts');
  const queueModule = loadTsModule(queuePath, {
    './storage-error-taxonomy': {
      classifyStorageError: () => 'UNKNOWN',
    },
  });

  const delaySeconds = queueModule.nonConsumingRetryBackoffSeconds();
  assert.equal(delaySeconds >= 30, true);
});

test('storage worker state exposes control status transitions', async () => {
  const queuePath = path.join(servicesDir, 'storage-sync-queue.ts');
  const queueModule = loadTsModule(queuePath, {
    './storage-error-taxonomy': {
      classifyStorageError: () => 'UNKNOWN',
    },
  });

  queueModule.reportStorageSyncWorkerControl({
    desiredEnabled: false,
    forceDisabled: false,
    pauseRequested: true,
    enabled: true,
  });
  queueModule.pauseStorageSyncWorker();
  queueModule.reportStorageSyncWorkerStopped();
  assert.equal(queueModule.getStorageSyncWorkerState().controlStatus, 'PAUSED');

  queueModule.reportStorageSyncWorkerControl({
    desiredEnabled: true,
    forceDisabled: false,
    pauseRequested: false,
    enabled: true,
  });
  queueModule.resumeStorageSyncWorker();
  queueModule.reportStorageSyncWorkerStarted({
    enabled: true,
    running: true,
    instanceId: 'runner',
    pid: 1,
    intervalMs: 1000,
  });
  assert.equal(queueModule.getStorageSyncWorkerState().controlStatus, 'RUNNING');

  queueModule.reportStorageSyncWorkerControl({
    desiredEnabled: true,
    forceDisabled: true,
    pauseRequested: true,
    enabled: false,
  });
  queueModule.reportStorageSyncWorkerStopped();
  assert.equal(queueModule.getStorageSyncWorkerState().controlStatus, 'DISABLED');
});

test('storage sync job timeout scales with adaptive minimum upload rate', async () => {
  process.env.STORAGE_S3_ADAPTIVE_MIN_UPLOAD_BYTES_PER_SEC = '25000';
  const workerPath = path.join(__dirname, '..', 'src', 'bootstrap', 'storage-sync-worker.ts');
  const workerModule = loadTsModule(workerPath, {
    '@aws-sdk/client-s3': {
      HeadObjectCommand: class HeadObjectCommand {},
      PutObjectCommand: class PutObjectCommand {},
    },
    '../services/storage-runtime-config': loadTsModule(path.join(servicesDir, 'storage-runtime-config.ts')),
    '../services/storage-s3-client-manager': { getSharedS3Client: () => ({}) },
    '../services/storage-s3-scheduler': { runWithStorageScheduler: async () => ({}) },
    '../services/storage-bandwidth-limiter': {
      applyS3UploadBandwidthLimit: ({ body }) => body,
      buildStorageResourceGroupKey: () => 'test',
      getStorageBandwidthLimiterSnapshot: () => ({ activeUploadStreams: 0, groups: [] }),
      disposeS3TransferBody: () => undefined,
    },
    '../services/storage-pending': {
      createPendingReadStream: async () => ({}),
      openPendingFileReadStream: async () => ({}),
      readPendingFileBuffer: async () => Buffer.alloc(0),
      deletePendingFile: async () => undefined,
    },
    '../services/storage-cache': { writeStorageCache: async () => undefined },
    '../services/storage-service': {
      readS3ConfigFromStorage: () => ({}),
      readStorageConfigMaxFileSizeBytes: () => null,
      resolveCredentialFromAlias: () => ({}),
    },
    '../services/storage-sync-queue': {
      claimNextStorageSyncJob: async () => null,
      heartbeatStorageSyncJob: async () => false,
      markStorageSyncJobFailed: async () => undefined,
      markStorageSyncJobSynced: async () => false,
      reportStorageSyncWorkerError: () => undefined,
      reportStorageSyncWorkerControl: () => undefined,
      reportStorageSyncWorkerRecovery: () => undefined,
      reportStorageSyncWorkerStarted: () => undefined,
      reportStorageSyncWorkerStopped: () => undefined,
      reportStorageSyncWorkerTick: () => undefined,
      recoverExpiredStorageSyncLeases: async () => ({ recovered: 0, jobIds: [] }),
      resolveStorageSyncRunnerId: () => 'runner',
      getStorageSyncWorkerState: () => ({ paused: false }),
    },
  });

  const timeoutMs = workerModule.resolveStorageSyncJobTimeoutMs({
    configuredTimeoutMs: 120000,
    fileSizeBytes: 17145751,
  });
  assert.equal(timeoutMs >= 700000, true);
});

test('storage bandwidth limiter throttles upload stream by configured rate', async () => {
  process.env.STORAGE_S3_BANDWIDTH_LIMITER_ENABLED = 'true';
  process.env.STORAGE_S3_UPLOAD_BANDWIDTH_BYTES_PER_SEC = '10000';
  process.env.STORAGE_S3_DOWNLOAD_BANDWIDTH_BYTES_PER_SEC = '10000';
  process.env.STORAGE_S3_AGGREGATE_BANDWIDTH_BYTES_PER_SEC = '10000';
  process.env.STORAGE_S3_BANDWIDTH_BURST_MS = '20';
  process.env.STORAGE_S3_BANDWIDTH_CHUNK_BYTES = '256';

  const modulePath = path.join(servicesDir, 'storage-bandwidth-limiter.ts');
  const limiter = loadTsModule(modulePath, {
    './storage-runtime-config': loadTsModule(path.join(servicesDir, 'storage-runtime-config.ts')),
  });

  const startedAt = Date.now();
  const limitedStream = limiter.applyS3UploadBandwidthLimit({
    body: Buffer.alloc(3000, 7),
    resourceGroupKey: 'group-a',
  });

  let bytes = 0;
  for await (const chunk of limitedStream) {
    bytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk || ''));
  }
  const elapsedMs = Date.now() - startedAt;

  assert.equal(bytes, 3000);
  assert.equal(elapsedMs >= 180, true);
});

test('storage bandwidth limiter enforces shared aggregate budget across concurrent streams', async () => {
  process.env.STORAGE_S3_BANDWIDTH_LIMITER_ENABLED = 'true';
  process.env.STORAGE_S3_UPLOAD_BANDWIDTH_BYTES_PER_SEC = '20000';
  process.env.STORAGE_S3_DOWNLOAD_BANDWIDTH_BYTES_PER_SEC = '20000';
  process.env.STORAGE_S3_AGGREGATE_BANDWIDTH_BYTES_PER_SEC = '10000';
  process.env.STORAGE_S3_BANDWIDTH_BURST_MS = '20';
  process.env.STORAGE_S3_BANDWIDTH_CHUNK_BYTES = '256';

  const modulePath = path.join(servicesDir, 'storage-bandwidth-limiter.ts');
  const limiter = loadTsModule(modulePath, {
    './storage-runtime-config': loadTsModule(path.join(servicesDir, 'storage-runtime-config.ts')),
  });

  const consume = async (stream) => {
    let bytes = 0;
    for await (const chunk of stream) {
      bytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk || ''));
    }
    return bytes;
  };

  const startedAt = Date.now();
  const first = limiter.applyS3UploadBandwidthLimit({
    body: Buffer.alloc(4000, 1),
    resourceGroupKey: 'group-b',
  });
  const second = limiter.applyS3UploadBandwidthLimit({
    body: Buffer.alloc(4000, 2),
    resourceGroupKey: 'group-b',
  });

  const [firstBytes, secondBytes] = await Promise.all([
    consume(first),
    consume(second),
  ]);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(firstBytes, 4000);
  assert.equal(secondBytes, 4000);
  assert.equal(elapsedMs >= 600, true);
});

test('100 consecutive failed PUT attempts cleanup stream lifecycle and scheduler permits', async () => {
  process.env.STORAGE_S3_BANDWIDTH_LIMITER_ENABLED = 'true';
  process.env.STORAGE_S3_UPLOAD_BANDWIDTH_BYTES_PER_SEC = '50000';
  process.env.STORAGE_S3_DOWNLOAD_BANDWIDTH_BYTES_PER_SEC = '50000';
  process.env.STORAGE_S3_AGGREGATE_BANDWIDTH_BYTES_PER_SEC = '100000';
  process.env.STORAGE_S3_BANDWIDTH_BURST_MS = '20';
  process.env.STORAGE_S3_BANDWIDTH_CHUNK_BYTES = '1024';
  process.env.STORAGE_S3_MAX_ATTEMPTS = '1';
  process.env.STORAGE_CIRCUIT_BREAKER_ENABLED = 'false';
  process.env.STORAGE_SCHEDULER_ENABLED = 'true';
  process.env.STORAGE_S3_REQUESTS_PER_SECOND = '50';

  const runtimeConfig = loadTsModule(path.join(servicesDir, 'storage-runtime-config.ts'));
  const limiter = loadTsModule(path.join(servicesDir, 'storage-bandwidth-limiter.ts'), {
    './storage-runtime-config': runtimeConfig,
  });
  const scheduler = loadTsModule(path.join(servicesDir, 'storage-s3-scheduler.ts'), {
    './storage-runtime-config': runtimeConfig,
    './storage-log-sanitizer': loadTsModule(path.join(servicesDir, 'storage-log-sanitizer.ts')),
    './storage-metrics': loadTsModule(path.join(servicesDir, 'storage-metrics.ts'), {
      './storage-runtime-config': runtimeConfig,
    }),
    './storage-bandwidth-limiter': limiter,
  });

  const tempFile = path.join(os.tmpdir(), `cogi-stream-leak-check-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`);
  const payload = Buffer.alloc(32 * 1024, 9);
  fs.writeFileSync(tempFile, payload);
  const baselineSize = fs.statSync(tempFile).size;
  const beforeHeap = process.memoryUsage().heapUsed;
  const beforeHandles = typeof process._getActiveHandles === 'function' ? process._getActiveHandles().length : 0;

  for (let index = 0; index < 100; index += 1) {
    const source = fs.createReadStream(tempFile);
    let closed = false;
    source.once('close', () => { closed = true; });
    const limitedBody = limiter.applyS3UploadBandwidthLimit({
      body: source,
      resourceGroupKey: 'mock-endpoint|mock-region|mock-bucket|MOCK_REF',
    });

    try {
      await scheduler.runWithStorageScheduler({
        operation: 'PUT',
        queue: 'background',
        sourceModule: 'stream-leak-regression',
        run: async () => {
          const error = new Error('Mock endpoint rejected before body read');
          error.name = 'SlowDown';
          error.code = 'SlowDown';
          error.$metadata = { httpStatusCode: 503, requestId: `mock-${index}` };
          throw error;
        },
      });
      assert.fail('Expected PUT to fail');
    } catch (error) {
      assert.equal(String(error?.code || error?.name || '').toUpperCase().includes('SLOWDOWN'), true);
    } finally {
      limiter.disposeS3TransferBody(limitedBody);
      limiter.disposeS3TransferBody(source);
    }

    const closeDeadline = Date.now() + 2000;
    while (!closed && Date.now() < closeDeadline) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(closed, true);

    const limiterSnapshot = limiter.getStorageBandwidthLimiterSnapshot();
    assert.equal(limiterSnapshot.activeUploadStreams, 0);

    const schedulerSnapshot = scheduler.getStorageSchedulerSnapshot();
    assert.equal(schedulerSnapshot.runningTotal, 0);
    assert.equal(schedulerSnapshot.runningBackground, 0);
  }

  await new Promise((resolve) => setTimeout(resolve, 50));
  const afterHeap = process.memoryUsage().heapUsed;
  const afterHandles = typeof process._getActiveHandles === 'function' ? process._getActiveHandles().length : beforeHandles;
  assert.equal(fs.existsSync(tempFile), true);
  assert.equal(fs.statSync(tempFile).size, baselineSize);
  assert.equal(afterHeap - beforeHeap < 64 * 1024 * 1024, true);
  assert.equal(afterHandles <= beforeHandles + 8, true);
  fs.unlinkSync(tempFile);
});

test('aws sdk putobject with bandwidth-limited stream sets valid headers and preserves payload', async () => {
  process.env.STORAGE_S3_BANDWIDTH_LIMITER_ENABLED = 'true';
  process.env.STORAGE_S3_UPLOAD_BANDWIDTH_BYTES_PER_SEC = '1000000';
  process.env.STORAGE_S3_DOWNLOAD_BANDWIDTH_BYTES_PER_SEC = '1000000';
  process.env.STORAGE_S3_AGGREGATE_BANDWIDTH_BYTES_PER_SEC = '1000000';
  process.env.STORAGE_S3_BANDWIDTH_BURST_MS = '50';
  process.env.STORAGE_S3_BANDWIDTH_CHUNK_BYTES = '8192';

  const runtimeConfigPath = path.join(servicesDir, 'storage-runtime-config.ts');
  const limiterPath = path.join(servicesDir, 'storage-bandwidth-limiter.ts');
  const runtimeModule = loadTsModule(runtimeConfigPath);
  runtimeModule.getStorageRuntimeConfig();
  const limiter = loadTsModule(limiterPath, {
    './storage-runtime-config': runtimeModule,
  });
  const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');

  const expectedPayload = Buffer.alloc(17_145_751, 5);
  let receivedPayload = Buffer.alloc(0);
  let receivedHeaders = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      receivedHeaders = req.headers;
      receivedPayload = Buffer.concat(chunks);
      res.statusCode = 200;
      res.setHeader('etag', '"etag-local-test"');
      res.end('');
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const endpoint = `http://127.0.0.1:${address.port}`;

  try {
    const client = new S3Client({
      endpoint,
      region: 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: 'test-key',
        secretAccessKey: 'test-secret',
      },
      maxAttempts: 1,
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });

    const limitedBody = limiter.applyS3UploadBandwidthLimit({
      body: Readable.from(expectedPayload),
      resourceGroupKey: 'endpoint|region|bucket|cred',
    });

    const response = await client.send(new PutObjectCommand({
      Bucket: 'bucket',
      Key: 'tenants/vkl/community/job4.bin',
      Body: limitedBody,
      ContentLength: expectedPayload.length,
      ContentType: 'application/octet-stream',
    }));

    assert.equal(String(response.ETag || '').includes('etag-local-test'), true);
    assert.equal(receivedPayload.length, expectedPayload.length);
    assert.equal(crypto.createHash('sha256').update(receivedPayload).digest('hex'), crypto.createHash('sha256').update(expectedPayload).digest('hex'));
    assert.equal(receivedHeaders['x-amz-decoded-content-length'] === undefined || /^\d+$/.test(String(receivedHeaders['x-amz-decoded-content-length'])), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('storage scheduler resumes queued task after rate-limit window', async () => {
  const schedulerPath = path.join(servicesDir, 'storage-s3-scheduler.ts');
  const schedulerModule = loadTsModule(schedulerPath, {
    './storage-runtime-config': {
      getStorageRuntimeConfig: () => ({
        schedulerEnabled: true,
        s3MaxConcurrency: 2,
        s3BackgroundConcurrency: 2,
        s3RequestsPerSecond: 1,
        s3MaxAttempts: 1,
        circuitBreakerEnabled: false,
        circuitBreakerCooldownSeconds: 30,
      }),
    },
    './storage-metrics': {
      recordStorageMetric: () => undefined,
    },
    './storage-log-sanitizer': {
      sanitizeStorageLogValue: (value) => value,
    },
    './storage-bandwidth-limiter': {
      reportStorageAdaptiveEvent: () => undefined,
    },
  });

  const started = [];
  const startedAt = Date.now();

  const first = schedulerModule.runWithStorageScheduler({
    operation: 'PUT',
    queue: 'background',
    run: async () => {
      started.push('first');
      return 'first-ok';
    },
  });

  const second = schedulerModule.runWithStorageScheduler({
    operation: 'PUT',
    queue: 'background',
    run: async () => {
      started.push('second');
      return 'second-ok';
    },
  });

  const [firstResult, secondResult] = await Promise.all([first, second]);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(firstResult, 'first-ok');
  assert.equal(secondResult, 'second-ok');
  assert.deepEqual(started, ['first', 'second']);
  assert.equal(elapsedMs >= 900, true);
});

test('storage scheduler rejects quickly when circuit is open', async () => {
  const previousStrapi = global.strapi;
  const warnLogs = [];
  global.strapi = {
    log: {
      warn: (message) => warnLogs.push(String(message || '')),
      error: () => undefined,
    },
  };
  const schedulerPath = path.join(servicesDir, 'storage-s3-scheduler.ts');
  const schedulerModule = loadTsModule(schedulerPath, {
    './storage-runtime-config': {
      getStorageRuntimeConfig: () => ({
        schedulerEnabled: true,
        s3MaxConcurrency: 2,
        s3BackgroundConcurrency: 2,
        s3RequestsPerSecond: 50,
        s3MaxAttempts: 2,
        circuitBreakerEnabled: true,
        circuitBreakerCooldownSeconds: 30,
      }),
    },
    './storage-metrics': {
      recordStorageMetric: () => undefined,
    },
    './storage-log-sanitizer': {
      sanitizeStorageLogValue: (value) => value,
    },
    './storage-bandwidth-limiter': {
      reportStorageAdaptiveEvent: () => undefined,
    },
  });

  try {
    await assert.rejects(() => schedulerModule.runWithStorageScheduler({
      operation: 'PUT',
      queue: 'background',
      classifyError: () => ({ retryable: true, throttled: true }),
      run: async () => {
        throw Object.assign(new Error('throttled'), { status: 429, code: 'SlowDown' });
      },
    }));

    await assert.rejects(async () => {
      const result = await Promise.race([
        schedulerModule.runWithStorageScheduler({
          operation: 'PUT',
          queue: 'background',
          run: async () => 'ok',
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('WAITED_TOO_LONG')), 500)),
      ]);
      return result;
    }, (error) => String(error?.code || '').includes('STORAGE_CIRCUIT_OPEN'));

    const snapshot = schedulerModule.getStorageSchedulerSnapshot();
    assert.equal(Number(snapshot.upstreamFailure?.consecutiveCount || 0), 0);
    assert.equal(warnLogs.some((entry) => entry.includes('circuit opened by throttled upstream failure')), true);
    const gatekeepingLog = warnLogs.find((entry) => entry.includes('request delayed by circuit gatekeeping') && entry.includes('"priorDispatchedAttempt":1'));
    assert.equal(Boolean(gatekeepingLog), true);
    assert.equal(gatekeepingLog.includes('"priorDispatchedAttempt":1'), true);
    assert.equal(gatekeepingLog.includes('"priorUpstreamHttpStatus":429'), true);
    assert.equal(gatekeepingLog.includes('"priorUpstreamErrorCode":"SlowDown"'), true);
  } finally {
    global.strapi = previousStrapi;
  }
});

test('storage scheduler internal runtime error does not open circuit', async () => {
  const schedulerPath = path.join(servicesDir, 'storage-s3-scheduler.ts');
  const schedulerModule = loadTsModule(schedulerPath, {
    './storage-runtime-config': {
      getStorageRuntimeConfig: () => ({
        schedulerEnabled: true,
        s3MaxConcurrency: 2,
        s3BackgroundConcurrency: 2,
        s3RequestsPerSecond: 50,
        s3MaxAttempts: 1,
        circuitBreakerEnabled: true,
        circuitBreakerCooldownSeconds: 30,
      }),
    },
    './storage-metrics': {
      recordStorageMetric: () => undefined,
    },
    './storage-log-sanitizer': {
      sanitizeStorageLogValue: (value) => value,
    },
    './storage-bandwidth-limiter': {
      reportStorageAdaptiveEvent: () => undefined,
    },
  });

  await assert.rejects(() => schedulerModule.runWithStorageScheduler({
    operation: 'PUT',
    queue: 'background',
    run: async () => {
      const error = new Error('Invalid value "undefined" for header "x-amz-decoded-content-length"');
      error.code = 'ERR_HTTP_INVALID_HEADER_VALUE';
      throw error;
    },
  }));

  const snapshot = schedulerModule.getStorageSchedulerSnapshot();
  assert.equal(snapshot.circuitState, 'CLOSED');
  assert.equal(Number(snapshot.circuitTransitions?.opened || 0), 0);
});

test('storage scheduler increases cooldown for consecutive PUT throttling and does not reset by HEAD success', async () => {
  const schedulerPath = path.join(servicesDir, 'storage-s3-scheduler.ts');
  const schedulerModule = loadTsModule(schedulerPath, {
    './storage-runtime-config': {
      getStorageRuntimeConfig: () => ({
        schedulerEnabled: true,
        s3MaxConcurrency: 2,
        s3BackgroundConcurrency: 2,
        s3RequestsPerSecond: 50,
        s3MaxAttempts: 1,
        circuitBreakerEnabled: true,
        circuitBreakerCooldownSeconds: 1,
        circuitBreakerMaxCooldownSeconds: 8,
      }),
    },
    './storage-metrics': {
      recordStorageMetric: () => undefined,
    },
    './storage-log-sanitizer': {
      sanitizeStorageLogValue: (value) => value,
    },
    './storage-bandwidth-limiter': {
      reportStorageAdaptiveEvent: () => undefined,
    },
  });

  await assert.rejects(() => schedulerModule.runWithStorageScheduler({
    operation: 'PUT',
    queue: 'background',
    classifyError: () => ({ retryable: false, throttled: true }),
    run: async () => {
      throw Object.assign(new Error('throttled-1'), { status: 503, code: 'SlowDown' });
    },
  }));
  let snapshot = schedulerModule.getStorageSchedulerSnapshot();
  assert.equal(Number(snapshot.upstreamFailure?.consecutivePutThrottlingCount || 0), 1);
  assert.equal(Number(snapshot.cooldownSeconds || 0), 1);

  await new Promise((resolve) => setTimeout(resolve, 1100));
  await assert.rejects(() => schedulerModule.runWithStorageScheduler({
    operation: 'PUT',
    queue: 'background',
    classifyError: () => ({ retryable: false, throttled: true }),
    run: async () => {
      throw Object.assign(new Error('throttled-2'), { status: 503, code: 'SlowDown' });
    },
  }));
  snapshot = schedulerModule.getStorageSchedulerSnapshot();
  assert.equal(Number(snapshot.upstreamFailure?.consecutivePutThrottlingCount || 0), 2);
  assert.equal(Number(snapshot.cooldownSeconds || 0) >= 2, true);

  await new Promise((resolve) => setTimeout(resolve, 2100));
  const headResult = await schedulerModule.runWithStorageScheduler({
    operation: 'HEAD',
    queue: 'background',
    run: async () => 'head-ok',
  });
  assert.equal(headResult, 'head-ok');

  snapshot = schedulerModule.getStorageSchedulerSnapshot();
  assert.equal(Number(snapshot.upstreamFailure?.consecutivePutThrottlingCount || 0), 2);
});

test('storage scheduler allows one background probe in half-open circuit', async () => {
  const previousStrapi = global.strapi;
  global.strapi = {
    log: {
      error: () => undefined,
    },
  };
  const schedulerPath = path.join(servicesDir, 'storage-s3-scheduler.ts');
  const schedulerModule = loadTsModule(schedulerPath, {
    './storage-runtime-config': {
      getStorageRuntimeConfig: () => ({
        schedulerEnabled: true,
        s3MaxConcurrency: 2,
        s3BackgroundConcurrency: 2,
        s3RequestsPerSecond: 50,
        s3MaxAttempts: 1,
        circuitBreakerEnabled: true,
        circuitBreakerCooldownSeconds: 1,
      }),
    },
    './storage-metrics': {
      recordStorageMetric: () => undefined,
    },
    './storage-log-sanitizer': {
      sanitizeStorageLogValue: (value) => value,
    },
    './storage-bandwidth-limiter': {
      reportStorageAdaptiveEvent: () => undefined,
    },
  });

  test('storage scheduler does not open circuit on HEAD 404 expected-negative result', async () => {
    const schedulerPath = path.join(servicesDir, 'storage-s3-scheduler.ts');
    const schedulerModule = loadTsModule(schedulerPath, {
      './storage-runtime-config': {
        getStorageRuntimeConfig: () => ({
          schedulerEnabled: true,
          s3MaxConcurrency: 2,
          s3BackgroundConcurrency: 2,
          s3RequestsPerSecond: 50,
          s3MaxAttempts: 1,
          circuitBreakerEnabled: true,
          circuitBreakerCooldownSeconds: 30,
        }),
      },
      './storage-metrics': {
        recordStorageMetric: () => undefined,
      },
      './storage-log-sanitizer': {
        sanitizeStorageLogValue: (value) => value,
      },
      './storage-bandwidth-limiter': {
        reportStorageAdaptiveEvent: () => undefined,
      },
    });

    await assert.rejects(() => schedulerModule.runWithStorageScheduler({
      operation: 'HEAD',
      queue: 'background',
      run: async () => {
        const notFound = new Error('UnknownError');
        notFound.name = 'NotFound';
        notFound.$metadata = { httpStatusCode: 404 };
        throw notFound;
      },
    }));

    const result = await schedulerModule.runWithStorageScheduler({
      operation: 'PUT',
      queue: 'background',
      run: async () => 'ok-after-404',
    });

    assert.equal(result, 'ok-after-404');
    const snapshot = schedulerModule.getStorageSchedulerSnapshot();
    assert.equal(snapshot.circuitState, 'CLOSED');
    assert.equal(Number(snapshot.circuitTransitions?.opened || 0), 0);
  });

  try {
    await assert.rejects(() => schedulerModule.runWithStorageScheduler({
      operation: 'PUT',
      queue: 'background',
      classifyError: () => ({ retryable: false, throttled: true }),
      run: async () => {
        throw Object.assign(new Error('throttled'), { status: 429, code: 'SlowDown' });
      },
    }));

    await new Promise((resolve) => setTimeout(resolve, 1100));

    const probe = await schedulerModule.runWithStorageScheduler({
      operation: 'PUT',
      queue: 'background',
      run: async () => 'probe-ok',
    });
    assert.equal(probe, 'probe-ok');

    const snapshot = schedulerModule.getStorageSchedulerSnapshot();
    assert.equal(snapshot.circuitState, 'CLOSED');
    assert.equal(Number(snapshot.circuitTransitions?.opened || 0) >= 1, true);
    assert.equal(Number(snapshot.circuitTransitions?.halfOpened || 0) >= 1, true);
    assert.equal(Number(snapshot.circuitTransitions?.closed || 0) >= 1, true);
    assert.equal(Number(snapshot.halfOpenProbe?.sent || 0) >= 1, true);
    assert.equal(Number(snapshot.halfOpenProbe?.succeeded || 0) >= 1, true);
    assert.equal(Boolean(snapshot.halfOpenProbe?.inFlight), false);
  } finally {
    global.strapi = previousStrapi;
  }
});

test('storage sync worker auto-recovers throttled mock S3 job to SYNCED', async () => {
  const previousStrapi = global.strapi;
  const workerPath = path.join(__dirname, '..', 'src', 'bootstrap', 'storage-sync-worker.ts');

  const jobState = {
    status: 'PENDING',
    attemptCount: 0,
    nextRetryAt: 0,
    leaseOwner: null,
    synced: false,
  };
  let putAttempts = 0;
  let markSyncedCalls = 0;
  let markFailedCalls = 0;
  let deletePendingCalls = 0;
  let deleteBeforeSynced = false;
  const putBodies = [];

  class HeadObjectCommand {
    constructor(input) {
      this.input = input;
      this.kind = 'HEAD';
    }
  }
  class PutObjectCommand {
    constructor(input) {
      this.input = input;
      this.kind = 'PUT';
    }
  }

  global.strapi = {
    log: {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
    db: {
      query: () => ({
        findOne: async () => ({
          id: 1,
          status: 'ACTIVE',
          moduleKey: 'community',
          mimeType: 'image/jpeg',
          checksum: 'abc',
          tenant: { id: 9, code: 'vkl' },
          storageConfig: {
            id: 11,
            provider: 's3',
          },
        }),
      }),
    },
  };

  process.env.STORAGE_SYNC_WORKER_ENABLED = 'true';
  process.env.STORAGE_SYNC_WORKER_INTERVAL_SECONDS = '1';
  process.env.STORAGE_SYNC_WORKER_MAX_CONCURRENCY = '1';
  process.env.STORAGE_S3_MAX_ATTEMPTS = '3';
  process.env.STORAGE_SYNC_WORKER_JOB_TIMEOUT_MS = '120000';

  const workerModule = loadTsModule(workerPath, {
    '@aws-sdk/client-s3': {
      HeadObjectCommand,
      PutObjectCommand,
    },
    '../services/storage-s3-client-manager': {
      getSharedS3Client: () => ({
        send: async (command) => {
          if (command instanceof HeadObjectCommand) {
            const notFound = new Error('UnknownError');
            notFound.name = 'NotFound';
            notFound.$metadata = { httpStatusCode: 404 };
            throw notFound;
          }
          if (command instanceof PutObjectCommand) {
            putAttempts += 1;
            putBodies.push(command.input?.Body);
            if (putAttempts === 1) {
              const slowdown = new Error('Please reduce your request rate.');
              slowdown.name = 'SlowDown';
              slowdown.code = 'SlowDown';
              slowdown.$metadata = { httpStatusCode: 503 };
              throw slowdown;
            }
            return { ETag: '"etag-v1"', $metadata: { httpStatusCode: 200 } };
          }
          return {};
        },
      }),
    },
    '../services/storage-s3-scheduler': {
      runWithStorageScheduler: async (options) => options.run(1),
    },
    '../services/storage-runtime-config': {
      getStorageRuntimeConfig: () => ({
        syncWorkerEnabled: true,
        syncWorkerForceDisabled: false,
        s3AdaptiveMinUploadBytesPerSecond: 25000,
      }),
    },
    '../services/storage-bandwidth-limiter': {
      buildStorageResourceGroupKey: () => 'test-group',
      applyS3UploadBandwidthLimit: ({ body }) => body,
      getStorageBandwidthLimiterSnapshot: () => ({ activeUploadStreams: 0, groups: [] }),
      disposeS3TransferBody: () => undefined,
    },
    '../services/storage-pending': {
      createPendingReadStream: async () => ({
        absolutePath: 'mock',
        size: 17,
        lastModified: new Date(),
      }),
      openPendingFileReadStream: async () => ({
        absolutePath: 'mock',
        size: 17,
        lastModified: new Date(),
        stream: Readable.from(Buffer.from('mock-file-content')),
      }),
      readPendingFileBuffer: async () => Buffer.from('mock-file-content'),
      deletePendingFile: async () => {
        deletePendingCalls += 1;
        if (!jobState.synced) deleteBeforeSynced = true;
      },
    },
    '../services/storage-cache': {
      writeStorageCache: async () => undefined,
    },
    '../services/storage-service': {
      readS3ConfigFromStorage: () => ({
        endpoint: 'https://s3.local',
        region: 'north1',
        bucket: 'bucket',
        credentialRef: 'VIETTEL_OBJECT_STORAGE',
        forcePathStyle: true,
      }),
      readStorageConfigMaxFileSizeBytes: () => null,
      resolveCredentialFromAlias: () => ({
        accessKeyId: 'key',
        secretAccessKey: 'secret',
      }),
    },
    '../services/storage-sync-queue': {
      resolveStorageSyncRunnerId: () => 'test-runner:1',
      getStorageSyncWorkerState: () => ({ paused: false }),
      reportStorageSyncWorkerControl: () => undefined,
      reportStorageSyncWorkerStarted: () => undefined,
      reportStorageSyncWorkerStopped: () => undefined,
      reportStorageSyncWorkerTick: () => undefined,
      reportStorageSyncWorkerRecovery: () => undefined,
      reportStorageSyncWorkerError: () => undefined,
      recoverExpiredStorageSyncLeases: async () => ({ recovered: 0, jobIds: [] }),
      heartbeatStorageSyncJob: async (jobId, runnerId) => {
        if (jobId === 88 && jobState.status === 'SYNCING' && jobState.leaseOwner === runnerId) {
          return true;
        }
        return false;
      },
      claimNextStorageSyncJob: async ({ runnerId }) => {
        if (jobState.synced || jobState.status === 'SYNCING') return null;
        if (jobState.status === 'RETRY_WAIT' && Date.now() < jobState.nextRetryAt) return null;
        if (!['PENDING', 'RETRY_WAIT'].includes(jobState.status)) return null;
        jobState.status = 'SYNCING';
        jobState.leaseOwner = runnerId;
        return {
          id: 88,
          file_asset_id: 1,
          pending_relative_path: 'tenants/vkl/mock.pending',
          checksum: 'abc',
          file_size: 17,
          object_key: 'tenants/vkl/community/mock.jpg',
        };
      },
      markStorageSyncJobFailed: async ({ runnerId }) => {
        markFailedCalls += 1;
        if (jobState.leaseOwner !== runnerId) return;
        jobState.leaseOwner = null;
        jobState.attemptCount += 1;
        jobState.status = 'RETRY_WAIT';
        jobState.nextRetryAt = Date.now() + 50;
      },
      markStorageSyncJobSynced: async ({ runnerId }) => {
        if (jobState.leaseOwner !== runnerId) return false;
        markSyncedCalls += 1;
        jobState.status = 'SYNCED';
        jobState.leaseOwner = null;
        jobState.synced = true;
        return true;
      },
    },
  });

  try {
    await workerModule.startStorageSyncWorker(global.strapi);
    const deadline = Date.now() + 12000;
    while (!jobState.synced && Date.now() < deadline) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(jobState.synced, true);
    assert.equal(markFailedCalls >= 1, true);
    assert.equal(markSyncedCalls >= 1, true);
    assert.equal(putAttempts >= 2, true);
    assert.equal(putBodies.length >= 2, true);
    assert.notEqual(putBodies[0], putBodies[1]);
    assert.equal(deletePendingCalls, 1);
    assert.equal(deleteBeforeSynced, false);
  } finally {
    await workerModule.stopStorageSyncWorker(global.strapi);
    global.strapi = previousStrapi;
  }
});

test('storage sync worker reuses remote object when HEAD checksum matches and skips PUT', async () => {
  const previousStrapi = global.strapi;
  const workerPath = path.join(__dirname, '..', 'src', 'bootstrap', 'storage-sync-worker.ts');
  let putAttempts = 0;
  let synced = false;

  class HeadObjectCommand { constructor(input) { this.input = input; } }
  class PutObjectCommand { constructor(input) { this.input = input; } }

  global.strapi = {
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    db: {
      query: () => ({
        findOne: async () => ({
          id: 1,
          status: 'ACTIVE',
          moduleKey: 'community',
          mimeType: 'image/jpeg',
          checksum: 'abc',
          tenant: { id: 9, code: 'vkl' },
          storageConfig: { id: 11 },
        }),
      }),
    },
  };

  process.env.STORAGE_SYNC_WORKER_ENABLED = 'true';
  process.env.STORAGE_SYNC_WORKER_INTERVAL_SECONDS = '1';
  process.env.STORAGE_SYNC_WORKER_MAX_CONCURRENCY = '1';
  process.env.STORAGE_S3_MAX_ATTEMPTS = '3';
  process.env.STORAGE_SYNC_WORKER_JOB_TIMEOUT_MS = '120000';

  const workerModule = loadTsModule(workerPath, {
    '@aws-sdk/client-s3': { HeadObjectCommand, PutObjectCommand },
    '../services/storage-s3-client-manager': {
      getSharedS3Client: () => ({
        send: async (command) => {
          if (command instanceof HeadObjectCommand) {
            return { ContentLength: 17, Metadata: { 'cogi-checksum': 'abc' }, ETag: '"etag-v1"' };
          }
          if (command instanceof PutObjectCommand) {
            putAttempts += 1;
            return { ETag: '"etag-put"' };
          }
          return {};
        },
      }),
    },
    '../services/storage-s3-scheduler': { runWithStorageScheduler: async (options) => options.run(1) },
    '../services/storage-runtime-config': {
      getStorageRuntimeConfig: () => ({
        syncWorkerEnabled: true,
        syncWorkerForceDisabled: false,
        s3AdaptiveMinUploadBytesPerSecond: 25000,
      }),
    },
    '../services/storage-bandwidth-limiter': {
      buildStorageResourceGroupKey: () => 'test-group',
      applyS3UploadBandwidthLimit: ({ body }) => body,
      getStorageBandwidthLimiterSnapshot: () => ({ activeUploadStreams: 0, groups: [] }),
      disposeS3TransferBody: () => undefined,
    },
    '../services/storage-pending': {
      createPendingReadStream: async () => ({
        absolutePath: 'mock',
        size: 17,
        lastModified: new Date(),
      }),
      openPendingFileReadStream: async () => ({
        absolutePath: 'mock',
        size: 17,
        lastModified: new Date(),
        stream: Readable.from(Buffer.from('mock-file-content')),
      }),
      readPendingFileBuffer: async () => Buffer.from('mock-file-content'),
      deletePendingFile: async () => undefined,
    },
    '../services/storage-cache': { writeStorageCache: async () => undefined },
    '../services/storage-service': {
      readS3ConfigFromStorage: () => ({ endpoint: 'https://s3.local', region: 'north1', bucket: 'bucket', credentialRef: 'VIETTEL_OBJECT_STORAGE', forcePathStyle: true }),
      readStorageConfigMaxFileSizeBytes: () => null,
      resolveCredentialFromAlias: () => ({ accessKeyId: 'key', secretAccessKey: 'secret' }),
    },
    '../services/storage-sync-queue': {
      resolveStorageSyncRunnerId: () => 'test-runner:2',
      getStorageSyncWorkerState: () => ({ paused: false }),
      reportStorageSyncWorkerControl: () => undefined,
      reportStorageSyncWorkerStarted: () => undefined,
      reportStorageSyncWorkerStopped: () => undefined,
      reportStorageSyncWorkerTick: () => undefined,
      reportStorageSyncWorkerRecovery: () => undefined,
      reportStorageSyncWorkerError: () => undefined,
      recoverExpiredStorageSyncLeases: async () => ({ recovered: 0, jobIds: [] }),
      heartbeatStorageSyncJob: async () => true,
      claimNextStorageSyncJob: async () => synced ? null : ({
        id: 89,
        file_asset_id: 1,
        pending_relative_path: 'tenants/vkl/mock.pending',
        checksum: 'abc',
        file_size: 17,
        object_key: 'tenants/vkl/community/mock.jpg',
      }),
      markStorageSyncJobFailed: async () => undefined,
      markStorageSyncJobSynced: async () => {
        synced = true;
        return true;
      },
    },
  });

  try {
    await workerModule.startStorageSyncWorker(global.strapi);
    const deadline = Date.now() + 3000;
    while (!synced && Date.now() < deadline) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(synced, true);
    assert.equal(putAttempts, 0);
  } finally {
    await workerModule.stopStorageSyncWorker(global.strapi);
    global.strapi = previousStrapi;
  }
});

test('storage sync worker does not treat HEAD 403 as not-found and does not delete pending', async () => {
  const previousStrapi = global.strapi;
  const workerPath = path.join(__dirname, '..', 'src', 'bootstrap', 'storage-sync-worker.ts');
  let deletePendingCalls = 0;
  let failedCalls = 0;

  class HeadObjectCommand { constructor(input) { this.input = input; } }
  class PutObjectCommand { constructor(input) { this.input = input; } }

  global.strapi = {
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    db: {
      query: () => ({
        findOne: async () => ({
          id: 1,
          status: 'ACTIVE',
          moduleKey: 'community',
          mimeType: 'image/jpeg',
          checksum: 'abc',
          tenant: { id: 9, code: 'vkl' },
          storageConfig: { id: 11 },
        }),
      }),
    },
  };

  process.env.STORAGE_SYNC_WORKER_ENABLED = 'true';
  process.env.STORAGE_SYNC_WORKER_INTERVAL_SECONDS = '1';
  process.env.STORAGE_SYNC_WORKER_MAX_CONCURRENCY = '1';
  process.env.STORAGE_S3_MAX_ATTEMPTS = '1';
  process.env.STORAGE_SYNC_WORKER_JOB_TIMEOUT_MS = '120000';

  let claimed = false;
  const workerModule = loadTsModule(workerPath, {
    '@aws-sdk/client-s3': { HeadObjectCommand, PutObjectCommand },
    '../services/storage-s3-client-manager': {
      getSharedS3Client: () => ({
        send: async (command) => {
          if (command instanceof HeadObjectCommand) {
            const denied = new Error('Forbidden');
            denied.name = 'AccessDenied';
            denied.$metadata = { httpStatusCode: 403 };
            throw denied;
          }
          return { ETag: '"etag-put"' };
        },
      }),
    },
    '../services/storage-s3-scheduler': { runWithStorageScheduler: async (options) => options.run(1) },
    '../services/storage-runtime-config': {
      getStorageRuntimeConfig: () => ({
        syncWorkerEnabled: true,
        syncWorkerForceDisabled: false,
        s3AdaptiveMinUploadBytesPerSecond: 25000,
      }),
    },
    '../services/storage-bandwidth-limiter': {
      buildStorageResourceGroupKey: () => 'test-group',
      applyS3UploadBandwidthLimit: ({ body }) => body,
      getStorageBandwidthLimiterSnapshot: () => ({ activeUploadStreams: 0, groups: [] }),
      disposeS3TransferBody: () => undefined,
    },
    '../services/storage-pending': {
      createPendingReadStream: async () => ({
        absolutePath: 'mock',
        size: 17,
        lastModified: new Date(),
      }),
      openPendingFileReadStream: async () => ({
        absolutePath: 'mock',
        size: 17,
        lastModified: new Date(),
        stream: Readable.from(Buffer.from('mock-file-content')),
      }),
      readPendingFileBuffer: async () => Buffer.from('mock-file-content'),
      deletePendingFile: async () => { deletePendingCalls += 1; },
    },
    '../services/storage-cache': { writeStorageCache: async () => undefined },
    '../services/storage-service': {
      readS3ConfigFromStorage: () => ({ endpoint: 'https://s3.local', region: 'north1', bucket: 'bucket', credentialRef: 'VIETTEL_OBJECT_STORAGE', forcePathStyle: true }),
      readStorageConfigMaxFileSizeBytes: () => null,
      resolveCredentialFromAlias: () => ({ accessKeyId: 'key', secretAccessKey: 'secret' }),
    },
    '../services/storage-sync-queue': {
      resolveStorageSyncRunnerId: () => 'test-runner:3',
      getStorageSyncWorkerState: () => ({ paused: false }),
      reportStorageSyncWorkerControl: () => undefined,
      reportStorageSyncWorkerStarted: () => undefined,
      reportStorageSyncWorkerStopped: () => undefined,
      reportStorageSyncWorkerTick: () => undefined,
      reportStorageSyncWorkerRecovery: () => undefined,
      reportStorageSyncWorkerError: () => undefined,
      recoverExpiredStorageSyncLeases: async () => ({ recovered: 0, jobIds: [] }),
      heartbeatStorageSyncJob: async () => true,
      claimNextStorageSyncJob: async () => {
        if (claimed) return null;
        claimed = true;
        return {
          id: 90,
          file_asset_id: 1,
          pending_relative_path: 'tenants/vkl/mock.pending',
          checksum: 'abc',
          file_size: 17,
          object_key: 'tenants/vkl/community/mock.jpg',
        };
      },
      markStorageSyncJobFailed: async () => { failedCalls += 1; },
      markStorageSyncJobSynced: async () => false,
    },
  });

  try {
    await workerModule.startStorageSyncWorker(global.strapi);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(failedCalls >= 1, true);
    assert.equal(deletePendingCalls, 0);
  } finally {
    await workerModule.stopStorageSyncWorker(global.strapi);
    global.strapi = previousStrapi;
  }
});

