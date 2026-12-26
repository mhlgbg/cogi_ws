import { getStorageRuntimeConfig } from './storage-runtime-config';

type OperationMetric = {
  total: number;
  success: number;
  failure: number;
  retryCount: number;
  throttleCount: number;
  latencies: number[];
};

type StorageMetricsState = {
  startedAt: string;
  totalRequest: number;
  successRequest: number;
  failedRequest: number;
  retryCount: number;
  throttleCount: number;
  operations: Record<string, OperationMetric>;
};

const MAX_LATENCY_SAMPLES = 2000;

const state: StorageMetricsState = {
  startedAt: new Date().toISOString(),
  totalRequest: 0,
  successRequest: 0,
  failedRequest: 0,
  retryCount: 0,
  throttleCount: 0,
  operations: {},
};

function ensureOperation(name: string): OperationMetric {
  if (!state.operations[name]) {
    state.operations[name] = {
      total: 0,
      success: 0,
      failure: 0,
      retryCount: 0,
      throttleCount: 0,
      latencies: [],
    };
  }
  return state.operations[name];
}

function pushLatency(samples: number[], value: number) {
  if (!Number.isFinite(value) || value < 0) return;
  samples.push(Math.floor(value));
  if (samples.length > MAX_LATENCY_SAMPLES) {
    samples.splice(0, samples.length - MAX_LATENCY_SAMPLES);
  }
}

function percentile(samples: number[], p: number): number | null {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

export function recordStorageMetric(input: {
  operation: string;
  success: boolean;
  durationMs: number;
  retries?: number;
  throttled?: boolean;
}) {
  if (!getStorageRuntimeConfig().metricsEnabled) return;

  const operation = input.operation || 'UNKNOWN';
  const metric = ensureOperation(operation);

  state.totalRequest += 1;
  metric.total += 1;

  if (input.success) {
    state.successRequest += 1;
    metric.success += 1;
  } else {
    state.failedRequest += 1;
    metric.failure += 1;
  }

  const retries = Math.max(0, Number(input.retries || 0));
  state.retryCount += retries;
  metric.retryCount += retries;

  if (input.throttled) {
    state.throttleCount += 1;
    metric.throttleCount += 1;
  }

  pushLatency(metric.latencies, input.durationMs);
}

export function readStorageMetricsSnapshot() {
  const operationEntries = Object.entries(state.operations).map(([operation, metric]) => {
    const latencyP95 = percentile(metric.latencies, 95);
    const latencyAvg = metric.latencies.length
      ? Math.round(metric.latencies.reduce((sum, value) => sum + value, 0) / metric.latencies.length)
      : null;
    return {
      operation,
      total: metric.total,
      success: metric.success,
      failure: metric.failure,
      retryCount: metric.retryCount,
      throttleCount: metric.throttleCount,
      latencyAvgMs: latencyAvg,
      latencyP95Ms: latencyP95,
      sampleSize: metric.latencies.length,
    };
  });

  return {
    scope: 'process',
    startedAt: state.startedAt,
    generatedAt: new Date().toISOString(),
    totalRequest: state.totalRequest,
    successRequest: state.successRequest,
    failedRequest: state.failedRequest,
    retryCount: state.retryCount,
    throttleCount: state.throttleCount,
    operations: operationEntries.sort((a, b) => a.operation.localeCompare(b.operation)),
  };
}

