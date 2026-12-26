type StorageRuntimeConfig = {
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
  s3RequestsPerSecond: number;
  s3MaxAttempts: number;
  circuitBreakerEnabled: boolean;
  circuitBreakerCooldownSeconds: number;
  httpCacheEnabled: boolean;
  metricsEnabled: boolean;
  s3ClientKeepAlive: boolean;
  s3ClientMaxSockets: number;
  s3ConnectTimeoutMs: number;
  s3RequestTimeoutMs: number;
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

let cached: StorageRuntimeConfig | null = null;
let validated = false;

export function getStorageRuntimeConfig(): StorageRuntimeConfig {
  if (cached) return cached;

  const config: StorageRuntimeConfig = {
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
    s3RequestsPerSecond: clampAtLeast(toInt(process.env.STORAGE_S3_REQUESTS_PER_SECOND, 5), 1),
    s3MaxAttempts: clampAtLeast(toInt(process.env.STORAGE_S3_MAX_ATTEMPTS, 3), 1),
    circuitBreakerEnabled: toBool(process.env.STORAGE_CIRCUIT_BREAKER_ENABLED, true),
    circuitBreakerCooldownSeconds: clampAtLeast(toInt(process.env.STORAGE_CIRCUIT_BREAKER_COOLDOWN_SECONDS, 30), 1),
    httpCacheEnabled: toBool(process.env.STORAGE_HTTP_CACHE_ENABLED, true),
    metricsEnabled: toBool(process.env.STORAGE_METRICS_ENABLED, true),
    s3ClientKeepAlive: toBool(process.env.STORAGE_S3_CLIENT_KEEP_ALIVE, true),
    s3ClientMaxSockets: clampAtLeast(toInt(process.env.STORAGE_S3_CLIENT_MAX_SOCKETS, 64), 1),
    s3ConnectTimeoutMs: clampAtLeast(toInt(process.env.STORAGE_S3_CONNECT_TIMEOUT_MS, 10_000), 100),
    s3RequestTimeoutMs: clampAtLeast(toInt(process.env.STORAGE_S3_REQUEST_TIMEOUT_MS, 60_000), 1000),
  };

  cached = config;
  return config;
}

export function validateStorageRuntimeConfig() {
  if (validated) return;
  validated = true;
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

  if (errors.length > 0) {
    throw new Error(`Invalid storage runtime config: ${errors.join('; ')}`);
  }
}

