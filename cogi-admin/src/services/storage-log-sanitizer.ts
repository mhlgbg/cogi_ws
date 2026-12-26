const SENSITIVE_PATTERNS: Array<[RegExp, string]> = [
  [/([?&](?:jwt|token|mediaToken|access_token)=)([^&#\s]+)/gi, '$1[redacted]'],
  [/(X-Amz-Signature=)([^&#\s]+)/gi, '$1[redacted]'],
  [/(X-Amz-Credential=)([^&#\s]+)/gi, '$1[redacted]'],
  [/(Authorization:\s*Bearer\s+)([A-Za-z0-9._-]+)/gi, '$1[redacted]'],
  [/(secretAccessKey["']?\s*[:=]\s*["']?)([^"',\s}]+)/gi, '$1[redacted]'],
  [/(accessKeyId["']?\s*[:=]\s*["']?)([^"',\s}]+)/gi, '$1[redacted]'],
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeString(value: string): string {
  let output = value;
  for (const [pattern, replacement] of SENSITIVE_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

export function sanitizeStorageLogValue(value: unknown): unknown {
  if (typeof value === 'string') return sanitizeString(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeStorageLogValue(item));
  if (!isPlainObject(value)) return value;

  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value)) {
    const lower = key.toLowerCase();
    if (
      lower.includes('token')
      || lower.includes('signature')
      || lower.includes('secret')
      || lower.includes('password')
      || lower.includes('credential')
      || lower.includes('authorization')
      || lower.includes('accesskey')
    ) {
      out[key] = '[redacted]';
      continue;
    }
    out[key] = sanitizeStorageLogValue(raw);
  }
  return out;
}

