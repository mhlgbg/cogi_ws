const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
  assert.equal(queueModule.shouldConsumeStorageSyncAttempt({ code: 'SlowDown' }), true);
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
        circuitBreakerCooldownSeconds: 30,
      }),
    },
    './storage-metrics': {
      recordStorageMetric: () => undefined,
    },
    './storage-log-sanitizer': {
      sanitizeStorageLogValue: (value) => value,
    },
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
    assert.equal(Number(snapshot.upstreamFailure?.consecutiveCount || 0), 1);
  } finally {
    global.strapi = previousStrapi;
  }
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
    '../services/storage-pending': {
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
      resolveCredentialFromAlias: () => ({
        accessKeyId: 'key',
        secretAccessKey: 'secret',
      }),
    },
    '../services/storage-sync-queue': {
      resolveStorageSyncRunnerId: () => 'test-runner:1',
      getStorageSyncWorkerState: () => ({ paused: false }),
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
    const deadline = Date.now() + 5000;
    while (!jobState.synced && Date.now() < deadline) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(jobState.synced, true);
    assert.equal(markFailedCalls >= 1, true);
    assert.equal(markSyncedCalls >= 1, true);
    assert.equal(putAttempts >= 2, true);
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
    '../services/storage-pending': { readPendingFileBuffer: async () => Buffer.from('mock-file-content'), deletePendingFile: async () => undefined },
    '../services/storage-cache': { writeStorageCache: async () => undefined },
    '../services/storage-service': {
      readS3ConfigFromStorage: () => ({ endpoint: 'https://s3.local', region: 'north1', bucket: 'bucket', credentialRef: 'VIETTEL_OBJECT_STORAGE', forcePathStyle: true }),
      resolveCredentialFromAlias: () => ({ accessKeyId: 'key', secretAccessKey: 'secret' }),
    },
    '../services/storage-sync-queue': {
      resolveStorageSyncRunnerId: () => 'test-runner:2',
      getStorageSyncWorkerState: () => ({ paused: false }),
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
    '../services/storage-pending': {
      readPendingFileBuffer: async () => Buffer.from('mock-file-content'),
      deletePendingFile: async () => { deletePendingCalls += 1; },
    },
    '../services/storage-cache': { writeStorageCache: async () => undefined },
    '../services/storage-service': {
      readS3ConfigFromStorage: () => ({ endpoint: 'https://s3.local', region: 'north1', bucket: 'bucket', credentialRef: 'VIETTEL_OBJECT_STORAGE', forcePathStyle: true }),
      resolveCredentialFromAlias: () => ({ accessKeyId: 'key', secretAccessKey: 'secret' }),
    },
    '../services/storage-sync-queue': {
      resolveStorageSyncRunnerId: () => 'test-runner:3',
      getStorageSyncWorkerState: () => ({ paused: false }),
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

