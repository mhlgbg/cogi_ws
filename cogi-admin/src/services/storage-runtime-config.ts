export type StorageRuntimeConfig = {
  syncWorkerEnabled: boolean;
  syncWorkerForceDisabled: boolean;
  cacheEnabled: boolean;
  cacheDir: string;
  cacheMaxBytes: number;
  cacheHighWatermark: number;
  cacheLowWatermark: number;
  cacheTtlSeconds: number;
  cacheMinFreeBytes: number;
  cacheMaxObjectBytes: number;
  schedulerEnabled: boolean;
  s3MaxConcurrency: number;
  s3BackgroundConcurrency: number;
  s3ForegroundConcurrency: number;
  s3RequestsPerSecond: number;
  s3MaxAttempts: number;
  circuitBreakerEnabled: boolean;
  circuitBreakerCooldownSeconds: number;
  circuitBreakerMaxCooldownSeconds: number;
  httpCacheEnabled: boolean;
  metricsEnabled: boolean;
  s3ClientKeepAlive: boolean;
  s3ClientMaxSockets: number;
  s3ConnectTimeoutMs: number;
  s3RequestTimeoutMs: number;
  s3RequestChecksumCalculation: 'WHEN_REQUIRED' | 'WHEN_SUPPORTED';
  s3BandwidthLimiterEnabled: boolean;
  s3UploadBytesPerSecond: number;
  s3DownloadBytesPerSecond: number;
  s3AggregateBytesPerSecond: number;
  s3BandwidthBurstMs: number;
  s3BandwidthChunkBytes: number;
  s3AdaptiveEnabled: boolean;
  s3AdaptiveMinUploadBytesPerSecond: number;
  s3AdaptiveMinDownloadBytesPerSecond: number;
  s3AdaptiveDecreaseFactor: number;
  s3AdaptiveIncreaseStepBytesPerSecond: number;
};

type RuntimeOverrideSource = {
  source: 'ENV_DEFAULT' | 'DB' | 'ENV_OVERRIDE' | 'RUNTIME';
  revision: number | null;
  resourceGroupCode: string | null;
  updatedAt: string | null;
};

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.floor(parsed);
}

function toBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  const normalized = toText(value).toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  return fallback;
}

function clampAtLeast(value: number, min: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.floor(value));
}

function clampBetween(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function toChecksumCalculation(value: unknown, fallback: 'WHEN_REQUIRED' | 'WHEN_SUPPORTED') {
  const normalized = toText(value).toUpperCase();
  if (normalized === 'WHEN_REQUIRED' || normalized === 'WHEN_SUPPORTED') return normalized;
  return fallback;
}

let runtimeOverrides: Partial<StorageRuntimeConfig> = {};
let runtimeOverrideSource: RuntimeOverrideSource = {
  source: 'ENV_DEFAULT',
  revision: null,
  resourceGroupCode: null,
  updatedAt: null,
};

function readBaseStorageRuntimeConfigFromEnv(): StorageRuntimeConfig {
  return {
    syncWorkerEnabled: toBool(process.env.STORAGE_SYNC_WORKER_ENABLED, true),
    syncWorkerForceDisabled: toBool(process.env.STORAGE_SYNC_WORKER_FORCE_DISABLED, false),
    cacheEnabled: toBool(process.env.STORAGE_CACHE_ENABLED, true),
    cacheDir: toText(process.env.STORAGE_CACHE_DIR) || './storage/cache',
    cacheMaxBytes: clampAtLeast(toInt(process.env.STORAGE_CACHE_MAX_BYTES, 20 * 1024 ** 3), 1024 ** 2),
    cacheHighWatermark: clampAtLeast(toInt(process.env.STORAGE_CACHE_HIGH_WATERMARK, 18 * 1024 ** 3), 1024 ** 2),
    cacheLowWatermark: clampAtLeast(toInt(process.env.STORAGE_CACHE_LOW_WATERMARK, 15 * 1024 ** 3), 1024 ** 2),
    cacheTtlSeconds: clampAtLeast(toInt(process.env.STORAGE_CACHE_TTL_SECONDS, 7 * 24 * 3600), 60),
    cacheMinFreeBytes: clampAtLeast(toInt(process.env.STORAGE_CACHE_MIN_FREE_BYTES, 30 * 1024 ** 3), 1024 ** 2),
    cacheMaxObjectBytes: clampAtLeast(toInt(process.env.STORAGE_CACHE_MAX_OBJECT_BYTES, 256 * 1024 ** 2), 1024 ** 2),
    schedulerEnabled: toBool(process.env.STORAGE_SCHEDULER_ENABLED, true),
    s3MaxConcurrency: clampAtLeast(toInt(process.env.STORAGE_S3_MAX_CONCURRENCY, 4), 1),
    s3BackgroundConcurrency: clampAtLeast(toInt(process.env.STORAGE_S3_BACKGROUND_CONCURRENCY, 1), 1),
    s3ForegroundConcurrency: clampAtLeast(toInt(process.env.STORAGE_S3_FOREGROUND_CONCURRENCY, 3), 1),
    s3RequestsPerSecond: clampAtLeast(toInt(process.env.STORAGE_S3_REQUESTS_PER_SECOND, 5), 1),
    s3MaxAttempts: clampAtLeast(toInt(process.env.STORAGE_S3_MAX_ATTEMPTS, 3), 1),
    circuitBreakerEnabled: toBool(process.env.STORAGE_CIRCUIT_BREAKER_ENABLED, true),
    circuitBreakerCooldownSeconds: clampAtLeast(toInt(process.env.STORAGE_CIRCUIT_BREAKER_COOLDOWN_SECONDS, 60), 1),
    circuitBreakerMaxCooldownSeconds: clampAtLeast(toInt(process.env.STORAGE_CIRCUIT_BREAKER_MAX_COOLDOWN_SECONDS, 900), 1),
    httpCacheEnabled: toBool(process.env.STORAGE_HTTP_CACHE_ENABLED, true),
    metricsEnabled: toBool(process.env.STORAGE_METRICS_ENABLED, true),
    s3ClientKeepAlive: toBool(process.env.STORAGE_S3_CLIENT_KEEP_ALIVE, true),
    s3ClientMaxSockets: clampAtLeast(toInt(process.env.STORAGE_S3_CLIENT_MAX_SOCKETS, 64), 1),
    s3ConnectTimeoutMs: clampAtLeast(toInt(process.env.STORAGE_S3_CONNECT_TIMEOUT_MS, 10_000), 100),
    s3RequestTimeoutMs: clampAtLeast(toInt(process.env.STORAGE_S3_REQUEST_TIMEOUT_MS, 60_000), 1000),
    s3RequestChecksumCalculation: toChecksumCalculation(process.env.STORAGE_S3_REQUEST_CHECKSUM_CALCULATION, 'WHEN_REQUIRED'),
    s3BandwidthLimiterEnabled: toBool(process.env.STORAGE_S3_BANDWIDTH_LIMITER_ENABLED, true),
    s3UploadBytesPerSecond: clampAtLeast(toInt(process.env.STORAGE_S3_UPLOAD_BANDWIDTH_BYTES_PER_SEC, 100_000), 1),
    s3DownloadBytesPerSecond: clampAtLeast(toInt(process.env.STORAGE_S3_DOWNLOAD_BANDWIDTH_BYTES_PER_SEC, 150_000), 1),
    s3AggregateBytesPerSecond: clampAtLeast(toInt(process.env.STORAGE_S3_AGGREGATE_BANDWIDTH_BYTES_PER_SEC, 200_000), 1),
    s3BandwidthBurstMs: clampAtLeast(toInt(process.env.STORAGE_S3_BANDWIDTH_BURST_MS, 100), 1),
    s3BandwidthChunkBytes: clampAtLeast(toInt(process.env.STORAGE_S3_BANDWIDTH_CHUNK_BYTES, 64 * 1024), 1024),
    s3AdaptiveEnabled: toBool(process.env.STORAGE_S3_ADAPTIVE_ENABLED, true),
    s3AdaptiveMinUploadBytesPerSecond: clampAtLeast(toInt(process.env.STORAGE_S3_ADAPTIVE_MIN_UPLOAD_BYTES_PER_SEC, 25_000), 1),
    s3AdaptiveMinDownloadBytesPerSecond: clampAtLeast(toInt(process.env.STORAGE_S3_ADAPTIVE_MIN_DOWNLOAD_BYTES_PER_SEC, 25_000), 1),
    s3AdaptiveDecreaseFactor: clampBetween(Number(process.env.STORAGE_S3_ADAPTIVE_DECREASE_FACTOR || 0.5), 0.1, 0.95, 0.5),
    s3AdaptiveIncreaseStepBytesPerSecond: clampAtLeast(toInt(process.env.STORAGE_S3_ADAPTIVE_INCREASE_STEP_BYTES_PER_SEC, 25_000), 1),
  };
}

function normalizeStorageRuntimeConfig(input: StorageRuntimeConfig): StorageRuntimeConfig {
  return {
    ...input,
    s3MaxConcurrency: clampAtLeast(input.s3MaxConcurrency, 1),
    s3BackgroundConcurrency: clampAtLeast(input.s3BackgroundConcurrency, 1),
    s3ForegroundConcurrency: clampAtLeast(input.s3ForegroundConcurrency, 1),
    s3RequestsPerSecond: clampAtLeast(input.s3RequestsPerSecond, 1),
    s3MaxAttempts: clampAtLeast(input.s3MaxAttempts, 1),
    circuitBreakerCooldownSeconds: clampAtLeast(input.circuitBreakerCooldownSeconds, 1),
    circuitBreakerMaxCooldownSeconds: clampAtLeast(input.circuitBreakerMaxCooldownSeconds, 1),
    s3UploadBytesPerSecond: clampAtLeast(input.s3UploadBytesPerSecond, 1),
    s3DownloadBytesPerSecond: clampAtLeast(input.s3DownloadBytesPerSecond, 1),
    s3AggregateBytesPerSecond: clampAtLeast(input.s3AggregateBytesPerSecond, 1),
    s3BandwidthBurstMs: clampAtLeast(input.s3BandwidthBurstMs, 1),
    s3BandwidthChunkBytes: clampAtLeast(input.s3BandwidthChunkBytes, 1024),
    s3AdaptiveMinUploadBytesPerSecond: clampAtLeast(input.s3AdaptiveMinUploadBytesPerSecond, 1),
    s3AdaptiveMinDownloadBytesPerSecond: clampAtLeast(input.s3AdaptiveMinDownloadBytesPerSecond, 1),
    s3AdaptiveDecreaseFactor: clampBetween(input.s3AdaptiveDecreaseFactor, 0.1, 0.95, 0.5),
    s3AdaptiveIncreaseStepBytesPerSecond: clampAtLeast(input.s3AdaptiveIncreaseStepBytesPerSecond, 1),
  };
}

export function getStorageRuntimeConfig(): StorageRuntimeConfig {
  const base = readBaseStorageRuntimeConfigFromEnv();
  return normalizeStorageRuntimeConfig({
    ...base,
    ...runtimeOverrides,
  });
}

export function setStorageRuntimeConfigOverrides(input: {
  overrides: Partial<StorageRuntimeConfig>;
  source: RuntimeOverrideSource['source'];
  revision?: number | null;
  resourceGroupCode?: string | null;
  updatedAt?: string | null;
}) {
  runtimeOverrides = { ...(input.overrides || {}) };
  runtimeOverrideSource = {
    source: input.source,
    revision: Number.isInteger(Number(input.revision)) ? Number(input.revision) : null,
    resourceGroupCode: toText(input.resourceGroupCode) || null,
    updatedAt: toText(input.updatedAt) || null,
  };
}

export function getStorageRuntimeConfigSourceSnapshot() {
  return {
    source: runtimeOverrideSource.source,
    revision: runtimeOverrideSource.revision,
    resourceGroupCode: runtimeOverrideSource.resourceGroupCode,
    updatedAt: runtimeOverrideSource.updatedAt,
  };
}

export function validateStorageRuntimeConfig() {
  const config = getStorageRuntimeConfig();
  const errors: string[] = [];

  if (config.cacheLowWatermark > config.cacheHighWatermark) {
    errors.push('STORAGE_CACHE_LOW_WATERMARK must be <= STORAGE_CACHE_HIGH_WATERMARK');
  }
  if (config.cacheHighWatermark > config.cacheMaxBytes) {
    errors.push('STORAGE_CACHE_HIGH_WATERMARK must be <= STORAGE_CACHE_MAX_BYTES');
  }
  if (config.s3BackgroundConcurrency > config.s3MaxConcurrency) {
    errors.push('STORAGE_S3_BACKGROUND_CONCURRENCY must be <= STORAGE_S3_MAX_CONCURRENCY');
  }
  if (config.s3ForegroundConcurrency > config.s3MaxConcurrency) {
    errors.push('STORAGE_S3_FOREGROUND_CONCURRENCY must be <= STORAGE_S3_MAX_CONCURRENCY');
  }
  if (config.s3AggregateBytesPerSecond > (config.s3UploadBytesPerSecond + config.s3DownloadBytesPerSecond)) {
    errors.push('STORAGE_S3_AGGREGATE_BANDWIDTH_BYTES_PER_SEC must be <= upload+download limits');
  }
  if (config.circuitBreakerMaxCooldownSeconds < config.circuitBreakerCooldownSeconds) {
    errors.push('STORAGE_CIRCUIT_BREAKER_MAX_COOLDOWN_SECONDS must be >= STORAGE_CIRCUIT_BREAKER_COOLDOWN_SECONDS');
  }
  if (config.s3AdaptiveMinUploadBytesPerSecond > config.s3UploadBytesPerSecond) {
    errors.push('STORAGE_S3_ADAPTIVE_MIN_UPLOAD_BYTES_PER_SEC must be <= STORAGE_S3_UPLOAD_BANDWIDTH_BYTES_PER_SEC');
  }
  if (config.s3AdaptiveMinDownloadBytesPerSecond > config.s3DownloadBytesPerSecond) {
    errors.push('STORAGE_S3_ADAPTIVE_MIN_DOWNLOAD_BYTES_PER_SEC must be <= STORAGE_S3_DOWNLOAD_BANDWIDTH_BYTES_PER_SEC');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid storage runtime config: ${errors.join('; ')}`);
  }
}

