const SENSITIVE_KEY_PATTERN =
  /(secret|token|password|passphrase|api_?key|access_?key|private_?key|credential|authorization|cookie|session|auth_?header|bearer)/i;

const MAX_DEPTH = 6;

const SECRET_STRING_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:cfut|cfat)_[A-Za-z0-9_-]{8,}/g, '[REDACTED_TOKEN]'],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{4,}=*/gi, 'Bearer [REDACTED]'],
  [/\b(Authorization|X-Vault-Token|X-Auth-Key|X-Auth-Email)\s*[:=]\s*([^\s,;'"]+)/gi, '$1: [REDACTED]'],
  [/([?&](?:token|api_?key|api_?token|secret|secret_id|password|access_token)=)([^&\s]+)/gi, '$1[REDACTED]'],
  [/\b(?:hvs|hvb)\.[A-Za-z0-9._-]{8,}/g, '[REDACTED_TOKEN]'],
  [/\bs\.[A-Za-z0-9]{16,}/g, '[REDACTED_TOKEN]'],
];

/**
 * Scrubs bearer tokens, vault headers, token literals, and query secrets from free-form text.
 */
export function redactString(input: string, extraSecrets: readonly string[] = []): string {
  let output = input;
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6 && output.includes(secret)) {
      output = output.split(secret).join('[REDACTED]');
    }
  }
  for (const [pattern, replacement] of SECRET_STRING_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

function redactValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  if (depth >= MAX_DEPTH) {
    return '[TRUNCATED]';
  }
  if (typeof value !== 'object') {
    return redactString(String(value));
  }
  if (seen.has(value)) {
    return '[CIRCULAR]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1, seen));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
      continue;
    }
    sanitized[key] = redactValue(entry, depth + 1, seen);
  }
  return sanitized;
}

/**
 * Strips or masks credential-like fields before storing metadata, returning API errors, or logging.
 */
export function redactSensitive(value: unknown): unknown {
  return redactValue(value, 0, new WeakSet<object>());
}

export function sanitizeMetadata(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const redacted = redactValue(value, 0, new WeakSet<object>());
  if (!redacted || typeof redacted !== 'object' || Array.isArray(redacted)) {
    return {};
  }
  return redacted as Record<string, unknown>;
}
