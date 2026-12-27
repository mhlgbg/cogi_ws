import { getStorageRuntimeConfig } from './storage-runtime-config';
import { recordStorageMetric } from './storage-metrics';
import { sanitizeStorageLogValue } from './storage-log-sanitizer';
import { reportStorageAdaptiveEvent } from './storage-bandwidth-limiter';

type QueueName = 'foreground' | 'background';
type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

type StorageOperation = 'GET' | 'HEAD' | 'PUT' | 'DELETE' | 'LIST' | 'UNKNOWN';
type ErrorSource = 'UPSTREAM' | 'INTERNAL_GATEKEEPING' | 'INTERNAL_RUNTIME';

type RunOptions<T> = {
  operation: StorageOperation;
  queue: QueueName;
  tenantCode?: string | null;
  syncJobId?: string | number | null;
  fileAssetId?: string | number | null;
  sourceModule?: string | null;
  requestOrigin?: string | null;
  correlationId?: string | null;
  run: (attempt: number) => Promise<T>;
  classifyError?: (error: any) => { retryable: boolean; throttled: boolean; retryAfterMs?: number | null };
  signal?: AbortSignal | null;
};

type Task<T> = {
  resolve: (value: T) => void;
  reject: (error: any) => void;
  options: RunOptions<T>;
  enqueuedAt: number;
};

const foregroundQueue: Array<Task<any>> = [];
const backgroundQueue: Array<Task<any>> = [];
let runningTotal = 0;
let runningBackground = 0;
let recentStarts: number[] = [];

let circuitState: CircuitState = 'CLOSED';
let circuitOpenedAt = 0;
let rateLimitTimer: NodeJS.Timeout | null = null;
let halfOpenBackgroundProbeInFlight = false;
let circuitHalfOpenedAt = 0;
let circuitClosedAt = 0;
let circuitLastTransitionAt = 0;
let circuitTransitionCounts = {
  opened: 0,
  halfOpened: 0,
  closed: 0,
};
let circuitDelayCounts = {
  total: 0,
  open: 0,
  halfOpenBackground: 0,
};
let halfOpenProbeStats = {
  sent: 0,
  succeeded: 0,
  failed: 0,
  lastSentAt: 0,
  lastSucceededAt: 0,
  lastFailedAt: 0,
};
let upstreamConsecutiveFailureCount = 0;
let upstreamLastFailureAt = 0;
let upstreamLastSuccessAt = 0;
let consecutivePutThrottlingCount = 0;
let currentCircuitCooldownSeconds = 0;
let currentCircuitNextRetryAt = 0;
let lastUpstreamError: {
  operation: StorageOperation;
  code: string;
  message: string;
  httpStatus: number | null;
  requestId: string | null;
  at: number;
} | null = null;
let lastSuccessfulPutAt = 0;

const MAX_QUEUE_SIZE = 2000;
const DEFAULT_QUEUE_TIMEOUT_MS = 30_000;

function nowMs() {
  return Date.now();
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function getStrapiLogger() {
  return (globalThis as any)?.strapi?.log || null;
}

function logInfo(message: string, payload?: any) {
  const logger = getStrapiLogger();
  if (!logger?.info) return;
  if (payload === undefined) {
    logger.info(message);
    return;
  }
  const sanitized = sanitizeStorageLogValue(payload);
  logger.info(`${message} ${JSON.stringify(sanitized)}`);
}

function logWarn(message: string, payload?: any) {
  const logger = getStrapiLogger();
  if (!logger?.warn) return;
  if (payload === undefined) {
    logger.warn(message);
    return;
  }
  const sanitized = sanitizeStorageLogValue(payload);
  logger.warn(`${message} ${JSON.stringify(sanitized)}`);
}

function logError(message: string, payload?: any) {
  const logger = getStrapiLogger();
  if (!logger?.error) return;
  if (payload === undefined) {
    logger.error(message);
    return;
  }
  const sanitized = sanitizeStorageLogValue(payload);
  logger.error(`${message} ${JSON.stringify(sanitized)}`);
}

function classifyDefault(error: any) {
  const code = toText(error?.code || error?.name).toLowerCase();
  const status = Number(error?.$metadata?.httpStatusCode || error?.statusCode || error?.status || 0);
  const message = toText(error?.message).toLowerCase();
  const retryAfterHeader = toText(error?.$response?.headers?.['retry-after'] || error?.$metadata?.retryAfter || '');
  const retryAfter = Number(retryAfterHeader);
  const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.floor(retryAfter * 1000) : null;

  const isClientStatus = status >= 400 && status < 500;
  const throttled = !isClientStatus && (
    status === 429
    || code.includes('slowdown')
    || code.includes('throttl')
    || message.includes('reduce your request rate')
  );
  const retryable = (throttled
    || status === 503
    || status === 500
    || status === 504
    || code.includes('timeout')
    || code.includes('econnreset')
    || code.includes('enotfound')
    || code.includes('network'))
    && !isClientStatus;

  return {
    retryable,
    throttled,
    retryAfterMs,
  };
}

function withJitter(baseMs: number) {
  const jitter = Math.floor(Math.random() * Math.max(100, Math.floor(baseMs * 0.3)));
  return baseMs + jitter;
}

function computeBackoffMs(attempt: number) {
  const base = Math.min(8000, 250 * Math.pow(2, Math.max(0, attempt - 1)));
  return withJitter(base);
}

function canStartTask(queue: QueueName) {
  const config = getStorageRuntimeConfig();
  const runningForeground = Math.max(0, runningTotal - runningBackground);
  if (runningTotal >= config.s3MaxConcurrency) return false;
  if (queue === 'background' && runningBackground >= config.s3BackgroundConcurrency) return false;
  if (queue === 'foreground' && runningForeground >= config.s3ForegroundConcurrency) return false;
  return true;
}

function getRateLimitDelayMs() {
  const config = getStorageRuntimeConfig();
  const thresholdMs = 1000;
  const now = nowMs();
  recentStarts = recentStarts.filter((timestamp) => now - timestamp < thresholdMs);
  if (recentStarts.length < config.s3RequestsPerSecond) return 0;
  const oldest = recentStarts[0];
  return Math.max(1, thresholdMs - (now - oldest));
}

function recordTaskStart() {
  recentStarts.push(nowMs());
}

function dequeueNextTask(): Task<any> | null {
  if (foregroundQueue.length > 0 && canStartTask('foreground')) {
    return foregroundQueue.shift() || null;
  }
  if (backgroundQueue.length > 0 && canStartTask('background')) {
    return backgroundQueue.shift() || null;
  }
  return null;
}

function markCircuitTransition(next: CircuitState, reason: string) {
  const previous = circuitState;
  if (previous === next) return;
  circuitState = next;
  const now = nowMs();
  circuitLastTransitionAt = now;
  if (next === 'OPEN') {
    circuitOpenedAt = now;
    circuitTransitionCounts.opened += 1;
  } else if (next === 'HALF_OPEN') {
    circuitHalfOpenedAt = now;
    circuitTransitionCounts.halfOpened += 1;
  } else if (next === 'CLOSED') {
    circuitClosedAt = now;
    circuitTransitionCounts.closed += 1;
  }
  const config = getStorageRuntimeConfig();
  const effectiveCooldownSeconds = currentCircuitCooldownSeconds > 0
    ? currentCircuitCooldownSeconds
    : config.circuitBreakerCooldownSeconds;
  const cooldownUntil = next === 'OPEN'
    ? new Date(now + effectiveCooldownSeconds * 1000).toISOString()
    : null;
  logInfo('[storage.scheduler] circuit transition', {
    previousState: previous,
    nextState: next,
    reason,
    failureCount: upstreamConsecutiveFailureCount,
    cooldownUntil,
    at: new Date(now).toISOString(),
    openedCount: circuitTransitionCounts.opened,
    halfOpenedCount: circuitTransitionCounts.halfOpened,
    closedCount: circuitTransitionCounts.closed,
  });
}

function openCircuit(operation: StorageOperation, throttled: boolean) {
  const config = getStorageRuntimeConfig();
  if (!config.circuitBreakerEnabled) return;
  if (operation === 'PUT' && throttled) {
    consecutivePutThrottlingCount += 1;
    const exponent = Math.max(0, consecutivePutThrottlingCount - 1);
    const adaptiveCooldown = Math.floor(config.circuitBreakerCooldownSeconds * Math.pow(2, exponent));
    const maxCooldownSeconds = Number(config.circuitBreakerMaxCooldownSeconds || config.circuitBreakerCooldownSeconds);
    currentCircuitCooldownSeconds = Math.min(maxCooldownSeconds, Math.max(config.circuitBreakerCooldownSeconds, adaptiveCooldown));
  } else {
    currentCircuitCooldownSeconds = config.circuitBreakerCooldownSeconds;
  }
  currentCircuitNextRetryAt = nowMs() + currentCircuitCooldownSeconds * 1000;
  markCircuitTransition('OPEN', 'throttled-background-failure');
}

function refreshCircuitState() {
  const config = getStorageRuntimeConfig();
  if (!config.circuitBreakerEnabled) {
    markCircuitTransition('CLOSED', 'circuit-breaker-disabled');
    circuitOpenedAt = 0;
    return;
  }
  if (circuitState !== 'OPEN') return;
  const cooldownSeconds = currentCircuitCooldownSeconds > 0 ? currentCircuitCooldownSeconds : config.circuitBreakerCooldownSeconds;
  if (nowMs() - circuitOpenedAt >= cooldownSeconds * 1000) {
    markCircuitTransition('HALF_OPEN', 'cooldown-elapsed');
  }
}

function closeCircuit(operation: StorageOperation) {
  markCircuitTransition('CLOSED', 'successful-probe');
  circuitOpenedAt = 0;
  currentCircuitNextRetryAt = 0;
  if (operation === 'PUT') {
    consecutivePutThrottlingCount = 0;
    const config = getStorageRuntimeConfig();
    currentCircuitCooldownSeconds = config.circuitBreakerCooldownSeconds;
    lastSuccessfulPutAt = nowMs();
  }
}

function classifySchedulerErrorSource(error: any): ErrorSource {
  const code = toText(error?.code || error?.Code || error?.name).toUpperCase();
  const status = Number(error?.$metadata?.httpStatusCode || error?.status || error?.statusCode || 0);
  if (['STORAGE_CIRCUIT_OPEN', 'STORAGE_HALF_OPEN_BACKGROUND', 'STORAGE_QUEUE_TIMEOUT', 'STORAGE_QUEUE_FULL'].includes(code)) {
    return 'INTERNAL_GATEKEEPING';
  }
  if (status >= 400 || code.includes('SLOWDOWN') || code.includes('THROTTL') || code.includes('TIMEOUT')) {
    return 'UPSTREAM';
  }
  return 'INTERNAL_RUNTIME';
}

function rejectTimedOutQueueTasks() {
  const now = nowMs();
  for (const queue of [foregroundQueue, backgroundQueue]) {
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      const task = queue[index];
      if (now - task.enqueuedAt <= DEFAULT_QUEUE_TIMEOUT_MS) continue;
      queue.splice(index, 1);
      task.reject(Object.assign(new Error('Storage scheduler queue timeout'), { code: 'STORAGE_QUEUE_TIMEOUT', status: 503 }));
    }
  }
}

async function executeTask<T>(task: Task<T>) {
  const config = getStorageRuntimeConfig();
  const startedAt = nowMs();
  const queue = task.options.queue;
  const operation = task.options.operation || 'UNKNOWN';
  const classify = task.options.classifyError || classifyDefault;
  let retries = 0;
  let lastError: any = null;
  let throttled = false;
  let usesHalfOpenBackgroundProbe = false;
  let latestSdkFailureAttempt: {
    attempt: number;
    retryable: boolean;
    throttled: boolean;
    upstreamHttpStatus: number | null;
    upstreamRequestId: string | null;
    upstreamResponseReceived: boolean;
    upstreamRequestDispatched: boolean;
    sdkInvocationStarted: boolean;
    errorName: string;
    errorCode: string;
    sanitizedErrorMessage: string;
  } | null = null;

  if (queue === 'background') runningBackground += 1;
  runningTotal += 1;

  try {
    for (let attempt = 1; attempt <= config.s3MaxAttempts; attempt += 1) {
      if (task.options.signal?.aborted) {
        lastError = Object.assign(new Error('Storage request aborted'), { code: 'ABORT_ERR', status: 499 });
        break;
      }

      refreshCircuitState();
      if (circuitState === 'OPEN') {
        circuitDelayCounts.total += 1;
        circuitDelayCounts.open += 1;
        lastError = Object.assign(new Error('Storage upstream temporarily unavailable'), { code: 'STORAGE_CIRCUIT_OPEN', status: 503 });
        break;
      }
      if (circuitState === 'HALF_OPEN' && queue === 'background') {
        if (halfOpenBackgroundProbeInFlight) {
          circuitDelayCounts.total += 1;
          circuitDelayCounts.halfOpenBackground += 1;
          lastError = Object.assign(new Error('Storage upstream is recovering; background request delayed'), { code: 'STORAGE_HALF_OPEN_BACKGROUND', status: 503 });
          break;
        }
        halfOpenBackgroundProbeInFlight = true;
        usesHalfOpenBackgroundProbe = true;
        halfOpenProbeStats.sent += 1;
        halfOpenProbeStats.lastSentAt = nowMs();
      }

      try {
        const output = await task.options.run(attempt);
        if (circuitState === 'HALF_OPEN') closeCircuit(operation);
        if (usesHalfOpenBackgroundProbe) {
          halfOpenProbeStats.succeeded += 1;
          halfOpenProbeStats.lastSucceededAt = nowMs();
        }
        const durationMs = nowMs() - startedAt;
        upstreamConsecutiveFailureCount = 0;
        upstreamLastSuccessAt = nowMs();
        reportStorageAdaptiveEvent({
          operation,
          throttled: false,
          success: true,
        });
        recordStorageMetric({
          operation,
          success: true,
          durationMs,
          retries,
          throttled,
        });
        task.resolve(output);
        return;
      } catch (error: any) {
        lastError = error;
        const classification = classify(error);
        throttled = throttled || classification.throttled;
        const retryable = Boolean(classification.retryable);
        const isLast = attempt >= config.s3MaxAttempts;
        const upstreamHttpStatus = Number(error?.$metadata?.httpStatusCode || error?.status || error?.statusCode || 0) || null;
        const upstreamRequestId = toText(error?.$metadata?.requestId || '') || null;
        const upstreamResponseReceived = upstreamHttpStatus !== null || Boolean(upstreamRequestId);
        latestSdkFailureAttempt = {
          attempt,
          retryable,
          throttled: Boolean(classification.throttled),
          upstreamHttpStatus,
          upstreamRequestId,
          upstreamResponseReceived,
          upstreamRequestDispatched: upstreamResponseReceived,
          sdkInvocationStarted: true,
          errorName: toText(error?.name) || 'Error',
          errorCode: toText(error?.Code || error?.code || ''),
          sanitizedErrorMessage: toText(error?.message || ''),
        };

        if (classification.throttled && queue === 'background') {
          openCircuit(operation, true);
          reportStorageAdaptiveEvent({
            operation,
            throttled: true,
            success: false,
          });
          logWarn('[storage.scheduler] circuit opened by throttled upstream failure', {
            reason: 'throttled-background-failure',
            operation,
            queue,
            tenantCode: task.options.tenantCode || null,
            syncJobId: task.options.syncJobId || null,
            fileAssetId: task.options.fileAssetId || null,
            sourceModule: task.options.sourceModule || null,
            requestOrigin: task.options.requestOrigin || null,
            correlationId: task.options.correlationId || null,
            errorSource: 'UPSTREAM',
            errorName: latestSdkFailureAttempt.errorName,
            errorCode: latestSdkFailureAttempt.errorCode,
            sanitizedErrorMessage: latestSdkFailureAttempt.sanitizedErrorMessage,
            upstreamHttpStatus: latestSdkFailureAttempt.upstreamHttpStatus,
            upstreamRequestId: latestSdkFailureAttempt.upstreamRequestId,
            upstreamRequestDispatched: latestSdkFailureAttempt.upstreamRequestDispatched,
            upstreamResponseReceived: latestSdkFailureAttempt.upstreamResponseReceived,
            schedulerAttemptStarted: true,
            sdkInvocationStarted: true,
            attempt,
            retryable,
            throttled: true,
            failureCountBeforeIncrement: upstreamConsecutiveFailureCount,
            circuitState,
          });
        }
        lastUpstreamError = {
          operation,
          code: toText(error?.Code || error?.code || ''),
          message: toText(error?.message || ''),
          httpStatus: upstreamHttpStatus,
          requestId: upstreamRequestId,
          at: nowMs(),
        };

        if (!retryable || isLast) break;

        retries += 1;
        const delayMs = classification.retryAfterMs && classification.retryAfterMs > 0
          ? classification.retryAfterMs
          : computeBackoffMs(attempt);
        await sleep(delayMs);
      }
    }

    const durationMs = nowMs() - startedAt;
    recordStorageMetric({
      operation,
      success: false,
      durationMs,
      retries,
      throttled,
    });

    if (lastError?.code === 'STORAGE_CIRCUIT_OPEN' || lastError?.code === 'STORAGE_HALF_OPEN_BACKGROUND') {
      logWarn('[storage.scheduler] request delayed by circuit gatekeeping', {
        reason: lastError?.code === 'STORAGE_CIRCUIT_OPEN' ? 'circuit-open' : 'half-open-background-delayed',
        operation,
        queue,
        tenantCode: task.options.tenantCode || null,
        syncJobId: task.options.syncJobId || null,
        fileAssetId: task.options.fileAssetId || null,
        sourceModule: task.options.sourceModule || null,
        requestOrigin: task.options.requestOrigin || null,
        correlationId: task.options.correlationId || null,
        errorSource: 'INTERNAL_GATEKEEPING',
        errorName: toText(lastError?.name) || 'Error',
        errorCode: toText(lastError?.Code || lastError?.code || ''),
        sanitizedErrorMessage: toText(lastError?.message || ''),
        upstreamHttpStatus: Number(lastError?.$metadata?.httpStatusCode || lastError?.status || 0) || null,
        circuitState,
        circuitDelayTotal: circuitDelayCounts.total,
        circuitDelayOpen: circuitDelayCounts.open,
        circuitDelayHalfOpen: circuitDelayCounts.halfOpenBackground,
        halfOpenProbeInFlight: halfOpenBackgroundProbeInFlight,
        failureCount: upstreamConsecutiveFailureCount,
        retryAllowedAt: circuitOpenedAt
          ? new Date(circuitOpenedAt + (currentCircuitCooldownSeconds || config.circuitBreakerCooldownSeconds) * 1000).toISOString()
          : null,
        upstreamRequestDispatched: false,
        upstreamResponseReceived: false,
        schedulerAttemptStarted: true,
        sdkInvocationStarted: false,
        attempt: retries + 1,
        priorDispatchedAttempt: latestSdkFailureAttempt?.attempt || null,
        priorUpstreamHttpStatus: latestSdkFailureAttempt?.upstreamHttpStatus || null,
        priorUpstreamRequestId: latestSdkFailureAttempt?.upstreamRequestId || null,
        priorUpstreamRequestDispatched: latestSdkFailureAttempt?.upstreamRequestDispatched ?? null,
        priorUpstreamResponseReceived: latestSdkFailureAttempt?.upstreamResponseReceived ?? null,
        priorSdkInvocationStarted: latestSdkFailureAttempt?.sdkInvocationStarted ?? null,
        priorUpstreamErrorName: latestSdkFailureAttempt?.errorName || null,
        priorUpstreamErrorCode: latestSdkFailureAttempt?.errorCode || null,
        priorUpstreamErrorMessage: latestSdkFailureAttempt?.sanitizedErrorMessage || null,
        priorRetryable: latestSdkFailureAttempt?.retryable ?? null,
        priorThrottled: latestSdkFailureAttempt?.throttled ?? null,
      });
      task.reject(lastError);
      return;
    }

    const errorSource = classifySchedulerErrorSource(lastError);
    if (errorSource === 'UPSTREAM') {
      upstreamConsecutiveFailureCount += 1;
      upstreamLastFailureAt = nowMs();
    }
    if (errorSource === 'INTERNAL_RUNTIME') {
      reportStorageAdaptiveEvent({
        operation,
        throttled: false,
        success: false,
      });
    }
    const upstreamHttpStatus = Number(lastError?.$metadata?.httpStatusCode || lastError?.status || 0) || null;
    const upstreamRequestId = toText(lastError?.$metadata?.requestId || '');
    const upstreamResponseReceived = upstreamHttpStatus !== null || Boolean(upstreamRequestId);
    const upstreamRequestDispatched = errorSource === 'UPSTREAM'
      ? true
      : (latestSdkFailureAttempt?.upstreamRequestDispatched ?? upstreamResponseReceived);
    const metadata = {
      operation,
      queue,
      tenantCode: task.options.tenantCode || null,
      syncJobId: task.options.syncJobId || null,
      fileAssetId: task.options.fileAssetId || null,
      sourceModule: task.options.sourceModule || null,
      requestOrigin: task.options.requestOrigin || null,
      correlationId: task.options.correlationId || null,
      errorName: toText(lastError?.name) || 'Error',
      errorCode: toText(lastError?.Code || lastError?.code || ''),
      sanitizedErrorMessage: toText(lastError?.message || ''),
      errorSource,
      upstreamHttpStatus,
      upstreamRequestId,
      circuitState,
      failureCount: upstreamConsecutiveFailureCount,
      upstreamRequestDispatched,
      upstreamResponseReceived,
      schedulerAttemptStarted: true,
      sdkInvocationStarted: true,
      attempt: retries + 1,
      totalRetryDelay: null,
      durationMs,
      currentCooldownSeconds: currentCircuitCooldownSeconds || config.circuitBreakerCooldownSeconds,
    };
    logError('[storage.scheduler] request failed', metadata);
    task.reject(lastError || new Error('Storage scheduler execution failed'));
  } finally {
    if (usesHalfOpenBackgroundProbe) {
      if (lastError) {
        halfOpenProbeStats.failed += 1;
        halfOpenProbeStats.lastFailedAt = nowMs();
      }
      halfOpenBackgroundProbeInFlight = false;
    }
    runningTotal = Math.max(0, runningTotal - 1);
    if (queue === 'background') runningBackground = Math.max(0, runningBackground - 1);
    schedulePump();
  }
}

let pumpScheduled = false;
function schedulePump() {
  if (pumpScheduled) return;
  pumpScheduled = true;
  setImmediate(() => {
    pumpScheduled = false;
    rejectTimedOutQueueTasks();
    refreshCircuitState();

    while (true) {
      const rateLimitDelayMs = getRateLimitDelayMs();
      if (rateLimitDelayMs > 0) {
        if ((foregroundQueue.length + backgroundQueue.length) > 0 && !rateLimitTimer) {
          rateLimitTimer = setTimeout(() => {
            rateLimitTimer = null;
            schedulePump();
          }, rateLimitDelayMs);
        }
        break;
      }

      const task = dequeueNextTask();
      if (!task) break;
      recordTaskStart();
      void executeTask(task);
    }
  });
}

export async function runWithStorageScheduler<T>(options: RunOptions<T>): Promise<T> {
  const config = getStorageRuntimeConfig();
  if (!config.schedulerEnabled) {
    const startedAt = nowMs();
    try {
      const output = await options.run(1);
      recordStorageMetric({
        operation: options.operation || 'UNKNOWN',
        success: true,
        durationMs: nowMs() - startedAt,
      });
      return output;
    } catch (error) {
      recordStorageMetric({
        operation: options.operation || 'UNKNOWN',
        success: false,
        durationMs: nowMs() - startedAt,
      });
      throw error;
    }
  }

  const queue = options.queue || 'foreground';
  if (foregroundQueue.length + backgroundQueue.length >= MAX_QUEUE_SIZE) {
    throw Object.assign(new Error('Storage scheduler queue is full'), { code: 'STORAGE_QUEUE_FULL', status: 503 });
  }

  return new Promise<T>((resolve, reject) => {
    const task: Task<T> = {
      resolve,
      reject,
      options,
      enqueuedAt: nowMs(),
    };
    if (queue === 'background') backgroundQueue.push(task);
    else foregroundQueue.push(task);
    schedulePump();
  });
}

export function getStorageSchedulerSnapshot() {
  refreshCircuitState();
  const config = getStorageRuntimeConfig();
  const effectiveCooldownSeconds = currentCircuitCooldownSeconds > 0
    ? currentCircuitCooldownSeconds
    : config.circuitBreakerCooldownSeconds;
  return {
    enabled: config.schedulerEnabled,
    circuitBreakerEnabled: config.circuitBreakerEnabled,
    circuitState,
    circuitOpenedAt: circuitOpenedAt ? new Date(circuitOpenedAt).toISOString() : null,
    circuitHalfOpenedAt: circuitHalfOpenedAt ? new Date(circuitHalfOpenedAt).toISOString() : null,
    circuitClosedAt: circuitClosedAt ? new Date(circuitClosedAt).toISOString() : null,
    circuitLastTransitionAt: circuitLastTransitionAt ? new Date(circuitLastTransitionAt).toISOString() : null,
    circuitTransitions: {
      opened: circuitTransitionCounts.opened,
      halfOpened: circuitTransitionCounts.halfOpened,
      closed: circuitTransitionCounts.closed,
    },
    circuitDelays: {
      total: circuitDelayCounts.total,
      open: circuitDelayCounts.open,
      halfOpenBackground: circuitDelayCounts.halfOpenBackground,
    },
    upstreamFailure: {
      consecutiveCount: upstreamConsecutiveFailureCount,
      lastFailureAt: upstreamLastFailureAt ? new Date(upstreamLastFailureAt).toISOString() : null,
      lastSuccessAt: upstreamLastSuccessAt ? new Date(upstreamLastSuccessAt).toISOString() : null,
      consecutivePutThrottlingCount,
      lastSuccessfulPutAt: lastSuccessfulPutAt ? new Date(lastSuccessfulPutAt).toISOString() : null,
      lastError: lastUpstreamError ? {
        operation: lastUpstreamError.operation,
        code: lastUpstreamError.code || null,
        message: lastUpstreamError.message || null,
        httpStatus: lastUpstreamError.httpStatus,
        requestId: lastUpstreamError.requestId,
        at: new Date(lastUpstreamError.at).toISOString(),
      } : null,
    },
    halfOpenProbe: {
      inFlight: halfOpenBackgroundProbeInFlight,
      sent: halfOpenProbeStats.sent,
      succeeded: halfOpenProbeStats.succeeded,
      failed: halfOpenProbeStats.failed,
      lastSentAt: halfOpenProbeStats.lastSentAt ? new Date(halfOpenProbeStats.lastSentAt).toISOString() : null,
      lastSucceededAt: halfOpenProbeStats.lastSucceededAt ? new Date(halfOpenProbeStats.lastSucceededAt).toISOString() : null,
      lastFailedAt: halfOpenProbeStats.lastFailedAt ? new Date(halfOpenProbeStats.lastFailedAt).toISOString() : null,
    },
    cooldownSeconds: effectiveCooldownSeconds,
    nextRetryAt: currentCircuitNextRetryAt ? new Date(currentCircuitNextRetryAt).toISOString() : null,
    maxCooldownSeconds: Number(config.circuitBreakerMaxCooldownSeconds || config.circuitBreakerCooldownSeconds),
    runningTotal,
    runningBackground,
    runningForeground: Math.max(0, runningTotal - runningBackground),
    queuedForeground: foregroundQueue.length,
    queuedBackground: backgroundQueue.length,
    totalConcurrency: config.s3MaxConcurrency,
    backgroundConcurrency: config.s3BackgroundConcurrency,
    foregroundConcurrency: config.s3ForegroundConcurrency,
    requestsPerSecond: config.s3RequestsPerSecond,
    maxAttempts: config.s3MaxAttempts,
    scope: 'process',
  };
}
