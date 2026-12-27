import { sanitizeStorageLogValue } from './storage-log-sanitizer';

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

export type StorageErrorCategory =
  | 'THROTTLING'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'PROVIDER_UNAVAILABLE'
  | 'ACCESS_DENIED'
  | 'OBJECT_NOT_FOUND'
  | 'FILE_SIZE_LIMIT_EXCEEDED'
  | 'UNKNOWN_ERROR';

export function classifyStorageError(error: any): StorageErrorCategory {
  const code = toText(error?.code || error?.Code || error?.name).toLowerCase();
  const message = toText(error?.message).toLowerCase();
  const status = Number(error?.$metadata?.httpStatusCode || error?.statusCode || error?.status || 0);

  if (code === 'storage_file_size_limit_exceeded') return 'FILE_SIZE_LIMIT_EXCEEDED';

  if (
    status === 429
    || code.includes('slowdown')
    || code.includes('throttl')
    || message.includes('reduce your request rate')
  ) return 'THROTTLING';

  if (
    code.includes('timeout')
    || code.includes('etimedout')
    || code.includes('aborted')
  ) return 'TIMEOUT';

  if (
    code.includes('econn')
    || code.includes('enotfound')
    || code.includes('network')
  ) return 'NETWORK_ERROR';

  if (status === 503 || status === 502 || status === 504) return 'PROVIDER_UNAVAILABLE';
  if (status === 403 || code.includes('accessdenied') || code.includes('signature')) return 'ACCESS_DENIED';
  if (status === 404 || code.includes('nosuchkey') || code.includes('notfound')) return 'OBJECT_NOT_FOUND';
  return 'UNKNOWN_ERROR';
}

export function buildStorageErrorLog(input: {
  operation: string;
  tenantCode?: unknown;
  fileAssetId?: unknown;
  sourceModule?: unknown;
  requestOrigin?: unknown;
  correlationId?: unknown;
  error: any;
  attempts?: unknown;
  totalRetryDelay?: unknown;
  durationMs?: unknown;
}) {
  const error = input.error;
  return sanitizeStorageLogValue({
    operation: toText(input.operation) || 'UNKNOWN',
    tenantCode: toText(input.tenantCode) || null,
    fileAssetId: toText(input.fileAssetId) || null,
    sourceModule: toText(input.sourceModule) || null,
    requestOrigin: toText(input.requestOrigin) || null,
    correlationId: toText(input.correlationId) || null,
    errorCategory: classifyStorageError(error),
    errorName: toText(error?.name) || 'Error',
    errorCode: toText(error?.code || error?.Code || ''),
    upstreamHttpStatus: Number(error?.$metadata?.httpStatusCode || error?.status || error?.statusCode || 0) || null,
    requestId: toText(error?.$metadata?.requestId || ''),
    attempts: Number(error?.$metadata?.attempts || input.attempts || 0) || null,
    totalRetryDelay: Number(error?.$metadata?.totalRetryDelay || input.totalRetryDelay || 0) || null,
    durationMs: Number(input.durationMs || 0) || null,
    message: toText(error?.message) || '',
  });
}

