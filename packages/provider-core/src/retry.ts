import { ProviderError } from './types.js';

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Fractional jitter applied to exponential backoff (default 0.2). */
  jitterRatio?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withRateLimitRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 150;
  const maxDelayMs = options.maxDelayMs ?? 5000;
  const jitterRatio = options.jitterRatio ?? 0.2;
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      const isRetryableProviderError = error instanceof ProviderError && error.retryable;
      if (!isRetryableProviderError || attempt >= maxAttempts) {
        throw error;
      }

      const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jitter = jitterRatio > 0 ? Math.floor(Math.random() * backoff * jitterRatio) : 0;
      const delayMs = error.retryAfterMs
        ? Math.min(maxDelayMs, error.retryAfterMs)
        : Math.min(maxDelayMs, backoff + jitter);
      await sleep(delayMs);
    }
  }

  throw lastError;
}
