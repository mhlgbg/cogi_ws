import { Readable, Transform } from 'node:stream';
import { getStorageRuntimeConfig } from './storage-runtime-config';

type BandwidthDirection = 'upload' | 'download';

type BucketConfig = {
  rateBytesPerSecond: number;
  capacityBytes: number;
};

class TokenBucket {
  private rateBytesPerSecond: number;
  private capacityBytes: number;
  private tokens: number;
  private lastRefillAtMs: number;
  private queue: Promise<void>;

  constructor(config: BucketConfig) {
    this.rateBytesPerSecond = Math.max(1, Math.floor(config.rateBytesPerSecond));
    this.capacityBytes = Math.max(1, Math.floor(config.capacityBytes));
    this.tokens = this.capacityBytes;
    this.lastRefillAtMs = Date.now();
    this.queue = Promise.resolve();
  }

  setRate(config: BucketConfig) {
    this.rateBytesPerSecond = Math.max(1, Math.floor(config.rateBytesPerSecond));
    this.capacityBytes = Math.max(1, Math.floor(config.capacityBytes));
    this.tokens = Math.min(this.tokens, this.capacityBytes);
    this.lastRefillAtMs = Date.now();
  }

  private refill() {
    const now = Date.now();
    const elapsedMs = Math.max(0, now - this.lastRefillAtMs);
    if (elapsedMs <= 0) return;
    this.lastRefillAtMs = now;
    const refillAmount = (this.rateBytesPerSecond * elapsedMs) / 1000;
    this.tokens = Math.min(this.capacityBytes, this.tokens + refillAmount);
  }

  private async consumeInternal(bytes: number) {
    let remaining = Math.max(0, Math.floor(bytes));
    while (remaining > 0) {
      this.refill();
      if (this.tokens >= 1) {
        const consumed = Math.min(remaining, Math.floor(this.tokens));
        this.tokens -= consumed;
        remaining -= consumed;
        continue;
      }

      const waitMs = Math.max(1, Math.ceil(1000 / this.rateBytesPerSecond));
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  consume(bytes: number): Promise<void> {
    const amount = Math.max(0, Math.floor(bytes));
    if (amount <= 0) return Promise.resolve();

    const operation = this.queue.then(
      () => this.consumeInternal(amount),
      () => this.consumeInternal(amount),
    );
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }
}

type LimiterGroup = {
  upload: TokenBucket;
  download: TokenBucket;
  aggregate: TokenBucket;
  configured: {
    uploadBps: number;
    downloadBps: number;
    aggregateBps: number;
  };
  effective: {
    uploadBps: number;
    downloadBps: number;
    aggregateBps: number;
  };
  counters: {
    uploadedBytes: number;
    downloadedBytes: number;
    throttlingEvents: number;
    lastThrottledAt: number;
    lastSuccessfulPutAt: number;
    lastSuccessfulGetAt: number;
  };
};

const limiterGroupMap = new Map<string, LimiterGroup>();
let globalActiveUploadStreams = 0;
let globalActiveDownloadStreams = 0;

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toPositiveInt(value: unknown, fallback: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.floor(parsed));
}

function computeBucketCapacityBytes(rateBytesPerSecond: number, burstMs: number) {
  const capacity = Math.floor((Math.max(1, rateBytesPerSecond) * Math.max(1, burstMs)) / 1000);
  return Math.max(1, capacity);
}

function resolveLimiterGroup(resourceGroupKey: string): LimiterGroup {
  const key = toText(resourceGroupKey) || 'default';
  const config = getStorageRuntimeConfig();
  const existing = limiterGroupMap.get(key);
  const burstMs = toPositiveInt(config.s3BandwidthBurstMs, 100);
  const uploadRate = toPositiveInt(config.s3UploadBytesPerSecond, 100_000);
  const downloadRate = toPositiveInt(config.s3DownloadBytesPerSecond, 150_000);
  const aggregateRate = toPositiveInt(config.s3AggregateBytesPerSecond, 200_000);

  if (existing) {
    existing.configured = {
      uploadBps: uploadRate,
      downloadBps: downloadRate,
      aggregateBps: aggregateRate,
    };
    if (existing.effective.uploadBps > uploadRate) existing.effective.uploadBps = uploadRate;
    if (existing.effective.downloadBps > downloadRate) existing.effective.downloadBps = downloadRate;
    if (existing.effective.aggregateBps > aggregateRate) existing.effective.aggregateBps = aggregateRate;
    return existing;
  }

  const group: LimiterGroup = {
    upload: new TokenBucket({
      rateBytesPerSecond: uploadRate,
      capacityBytes: computeBucketCapacityBytes(uploadRate, burstMs),
    }),
    download: new TokenBucket({
      rateBytesPerSecond: downloadRate,
      capacityBytes: computeBucketCapacityBytes(downloadRate, burstMs),
    }),
    aggregate: new TokenBucket({
      rateBytesPerSecond: aggregateRate,
      capacityBytes: computeBucketCapacityBytes(aggregateRate, burstMs),
    }),
    configured: {
      uploadBps: uploadRate,
      downloadBps: downloadRate,
      aggregateBps: aggregateRate,
    },
    effective: {
      uploadBps: uploadRate,
      downloadBps: downloadRate,
      aggregateBps: aggregateRate,
    },
    counters: {
      uploadedBytes: 0,
      downloadedBytes: 0,
      throttlingEvents: 0,
      lastThrottledAt: 0,
      lastSuccessfulPutAt: 0,
      lastSuccessfulGetAt: 0,
    },
  };
  limiterGroupMap.set(key, group);
  return group;
}

function normalizeBodyToReadable(body: any): Readable | null {
  if (!body) return null;
  if (body instanceof Readable) return body;
  if (Buffer.isBuffer(body)) return Readable.from(body);
  if (body instanceof Uint8Array) return Readable.from(Buffer.from(body));
  if (typeof body === 'string') return Readable.from(Buffer.from(body));
  if (typeof body?.[Symbol.asyncIterator] === 'function') return Readable.from(body);
  if (typeof body?.pipe === 'function' && typeof body?.on === 'function') return body as Readable;
  return null;
}

function createAbortError() {
  return Object.assign(new Error('Storage transfer aborted by signal'), {
    code: 'ABORT_ERR',
    status: 499,
  });
}

function createThrottledStream(input: {
  source: Readable;
  direction: BandwidthDirection;
  resourceGroupKey: string;
  signal?: AbortSignal | null;
}) {
  const config = getStorageRuntimeConfig();
  const chunkBytes = Math.max(1, Number(config.s3BandwidthChunkBytes || 64 * 1024));
  const limiterGroup = resolveLimiterGroup(input.resourceGroupKey);
  const directionBucket = input.direction === 'upload' ? limiterGroup.upload : limiterGroup.download;
  if (input.direction === 'upload') globalActiveUploadStreams += 1;
  else globalActiveDownloadStreams += 1;
  let finalized = false;
  const finalize = () => {
    if (finalized) return;
    finalized = true;
    if (input.direction === 'upload') globalActiveUploadStreams = Math.max(0, globalActiveUploadStreams - 1);
    else globalActiveDownloadStreams = Math.max(0, globalActiveDownloadStreams - 1);
    if (typeof (input.source as any)?.destroy === 'function' && !(input.source as any)?.destroyed) {
      try {
        (input.source as any).destroy();
      } catch {
        // noop
      }
    }
  };

  const throttle = new Transform({
    transform(chunk: any, encoding: BufferEncoding, callback) {
      const bodyChunk = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(typeof chunk === 'string' ? chunk : String(chunk || ''), encoding);
      if (bodyChunk.length <= 0) {
        callback();
        return;
      }

      const self = this;
      const processChunk = async () => {
        let offset = 0;
        while (offset < bodyChunk.length) {
          const nextOffset = Math.min(bodyChunk.length, offset + chunkBytes);
          const slice = bodyChunk.subarray(offset, nextOffset);
          const sliceLength = slice.length;
          const burstMs = Math.max(1, Number(getStorageRuntimeConfig().s3BandwidthBurstMs || 100));
          const effectiveDirectionRate = input.direction === 'upload' ? limiterGroup.effective.uploadBps : limiterGroup.effective.downloadBps;
          limiterGroup.aggregate.setRate({
            rateBytesPerSecond: limiterGroup.effective.aggregateBps,
            capacityBytes: computeBucketCapacityBytes(limiterGroup.effective.aggregateBps, burstMs),
          });
          directionBucket.setRate({
            rateBytesPerSecond: effectiveDirectionRate,
            capacityBytes: computeBucketCapacityBytes(effectiveDirectionRate, burstMs),
          });
          await Promise.all([
            limiterGroup.aggregate.consume(sliceLength),
            directionBucket.consume(sliceLength),
          ]);
          if (input.direction === 'upload') limiterGroup.counters.uploadedBytes += sliceLength;
          else limiterGroup.counters.downloadedBytes += sliceLength;
          self.push(slice);
          offset = nextOffset;
        }
      };

      void processChunk().then(() => callback(), (error) => callback(error));
    },
  });

  const signal = input.signal || null;
  if (signal) {
    const onAbort = () => {
      const error = createAbortError();
      throttle.destroy(error);
      input.source.destroy(error);
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
      throttle.once('close', () => signal.removeEventListener('abort', onAbort));
      input.source.once('close', () => signal.removeEventListener('abort', onAbort));
    }
  }

  input.source.on('error', (error) => throttle.destroy(error));
  input.source.once('close', finalize);
  input.source.once('end', finalize);
  throttle.once('close', finalize);
  input.source.pipe(throttle);
  return throttle;
}

export function buildStorageResourceGroupKey(input: {
  endpoint?: unknown;
  region?: unknown;
  bucket?: unknown;
  credentialRef?: unknown;
}) {
  const endpoint = toText(input.endpoint).toLowerCase();
  const region = toText(input.region).toLowerCase();
  const bucket = toText(input.bucket).toLowerCase();
  const credentialRef = toText(input.credentialRef);
  return `${endpoint}|${region}|${bucket}|${credentialRef}` || 'default';
}

export function applyS3UploadBandwidthLimit(input: {
  body: any;
  resourceGroupKey: string;
  signal?: AbortSignal | null;
}) {
  const config = getStorageRuntimeConfig();
  if (!config.s3BandwidthLimiterEnabled) return input.body;
  const source = normalizeBodyToReadable(input.body);
  if (!source) return input.body;
  return createThrottledStream({
    source,
    direction: 'upload',
    resourceGroupKey: input.resourceGroupKey,
    signal: input.signal || null,
  });
}

export function disposeS3TransferBody(body: any) {
  if (!body) return;
  if (typeof body?.destroy === 'function' && !body?.destroyed) {
    try {
      body.destroy();
    } catch {
      // noop
    }
  }
}

export function applyS3DownloadBandwidthLimit(input: {
  bodyStream: any;
  resourceGroupKey: string;
  signal?: AbortSignal | null;
}) {
  const config = getStorageRuntimeConfig();
  if (!config.s3BandwidthLimiterEnabled) return normalizeBodyToReadable(input.bodyStream);
  const source = normalizeBodyToReadable(input.bodyStream);
  if (!source) return null;
  return createThrottledStream({
    source,
    direction: 'download',
    resourceGroupKey: input.resourceGroupKey,
    signal: input.signal || null,
  });
}

export function getStorageBandwidthLimiterSnapshot() {
  const config = getStorageRuntimeConfig();
  const groups = Array.from(limiterGroupMap.entries()).map(([key, group]) => ({
    resourceGroupKey: key,
    configuredUploadBps: group.configured.uploadBps,
    configuredDownloadBps: group.configured.downloadBps,
    configuredAggregateBps: group.configured.aggregateBps,
    effectiveUploadBps: Math.max(1, Math.floor(group.effective.uploadBps)),
    effectiveDownloadBps: Math.max(1, Math.floor(group.effective.downloadBps)),
    effectiveAggregateBps: Math.max(1, Math.floor(group.effective.aggregateBps)),
    uploadedBytes: group.counters.uploadedBytes,
    downloadedBytes: group.counters.downloadedBytes,
    throttlingEvents: group.counters.throttlingEvents,
    lastThrottledAt: group.counters.lastThrottledAt ? new Date(group.counters.lastThrottledAt).toISOString() : null,
    lastSuccessfulPutAt: group.counters.lastSuccessfulPutAt ? new Date(group.counters.lastSuccessfulPutAt).toISOString() : null,
    lastSuccessfulGetAt: group.counters.lastSuccessfulGetAt ? new Date(group.counters.lastSuccessfulGetAt).toISOString() : null,
  }));
  return {
    enabled: config.s3BandwidthLimiterEnabled,
    resourceGroupCount: limiterGroupMap.size,
    activeUploadStreams: globalActiveUploadStreams,
    activeDownloadStreams: globalActiveDownloadStreams,
    defaults: {
      uploadBytesPerSecond: config.s3UploadBytesPerSecond,
      downloadBytesPerSecond: config.s3DownloadBytesPerSecond,
      aggregateBytesPerSecond: config.s3AggregateBytesPerSecond,
      burstMs: config.s3BandwidthBurstMs,
      chunkBytes: config.s3BandwidthChunkBytes,
    },
    groups,
  };
}

export function reportStorageAdaptiveEvent(input: {
  resourceGroupKey?: string | null;
  operation: 'PUT' | 'GET' | 'HEAD' | 'DELETE' | 'LIST' | 'UNKNOWN';
  throttled: boolean;
  success: boolean;
}) {
  const config = getStorageRuntimeConfig();
  if (!config.s3AdaptiveEnabled) return;
  const resourceGroupKey = toText(input.resourceGroupKey) || 'default';
  const group = resolveLimiterGroup(resourceGroupKey);
  const decreaseFactor = config.s3AdaptiveDecreaseFactor;
  const increaseStep = config.s3AdaptiveIncreaseStepBytesPerSecond;
  const minUpload = config.s3AdaptiveMinUploadBytesPerSecond;
  const minDownload = config.s3AdaptiveMinDownloadBytesPerSecond;

  if (input.throttled) {
    group.counters.throttlingEvents += 1;
    group.counters.lastThrottledAt = Date.now();
    if (input.operation === 'PUT') {
      group.effective.uploadBps = Math.max(minUpload, Math.floor(group.effective.uploadBps * decreaseFactor));
    }
    if (input.operation === 'GET') {
      group.effective.downloadBps = Math.max(minDownload, Math.floor(group.effective.downloadBps * decreaseFactor));
    }
  } else if (input.success) {
    if (input.operation === 'PUT') {
      group.counters.lastSuccessfulPutAt = Date.now();
      group.effective.uploadBps = Math.min(group.configured.uploadBps, Math.floor(group.effective.uploadBps + increaseStep));
    }
    if (input.operation === 'GET') {
      group.counters.lastSuccessfulGetAt = Date.now();
      group.effective.downloadBps = Math.min(group.configured.downloadBps, Math.floor(group.effective.downloadBps + increaseStep));
    }
  }

  group.effective.aggregateBps = Math.max(1, Math.min(group.configured.aggregateBps, group.effective.uploadBps + group.effective.downloadBps));
}

