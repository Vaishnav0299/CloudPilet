import { ProviderError, withRateLimitRetry } from '@cloudpilot/provider-core';
import { redactString } from '@cloudpilot/shared';
import type { z } from 'zod';
import {
  cloudflareAccountResultSchema,
  cloudflareDnsRecordSchema,
  cloudflarePagesProjectSchema,
  cloudflareR2BucketsResultSchema,
  cloudflareWorkerScriptSchema,
  cloudflareZoneSchema,
  createCloudflareEnvelopeSchema,
  tokenVerifyResultSchema,
  type CloudflareApiErrorItem,
  type CloudflareDnsRecord,
  type CloudflarePagesProject,
  type CloudflareR2Bucket,
  type CloudflareWorkerScript,
  type CloudflareZone,
} from './schemas.js';

export const CLOUDFLARE_API_BASE_URL = 'https://api.cloudflare.com/client/v4';
const MAX_PAGINATION_PAGES = 500;
const DEFAULT_PAGES_PER_PAGE = 10;

export type CloudflareHttpTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface CloudflareClientOptions {
  apiToken: string;
  timeoutMs?: number;
  maxConcurrent?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  transport?: CloudflareHttpTransport;
  sleep?: (ms: number) => Promise<void>;
  logger?: (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void;
}

class ConcurrencySemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.waiters.shift();
      if (next) {
        next();
      }
    }
  }
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(60_000, Math.round(seconds * 1000));
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isNaN(timestamp)) {
    return Math.min(60_000, Math.max(0, timestamp - Date.now()));
  }
  return undefined;
}

export function isCloudflareUnsupportedServiceError(
  httpStatus: number,
  errors: readonly CloudflareApiErrorItem[],
): boolean {
  if (httpStatus !== 400 && httpStatus !== 403 && httpStatus !== 404) {
    return false;
  }
  return errors.some(
    (item) =>
      item.code === 10002 ||
      item.code === 10042 ||
      /enable r2|not enabled|subscription required|not entangled|plan does not support/i.test(
        item.message,
      ),
  );
}

export class CloudflareApiClient {
  private readonly apiToken: string;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly jitterRatio: number;
  private readonly transport: CloudflareHttpTransport;
  private readonly sleep?: (ms: number) => Promise<void>;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly logger?: CloudflareClientOptions['logger'];

  constructor(options: CloudflareClientOptions) {
    this.apiToken = options.apiToken;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 200;
    this.maxDelayMs = options.maxDelayMs ?? 10_000;
    this.jitterRatio = options.jitterRatio ?? 0.2;
    this.transport = options.transport ?? fetch;
    this.sleep = options.sleep;
    this.semaphore = new ConcurrencySemaphore(Math.max(1, options.maxConcurrent ?? 3));
    this.logger = options.logger;
  }

  private redact(text: string): string {
    return redactString(text, [this.apiToken]);
  }

  private makeError(
    options: Omit<ConstructorParameters<typeof ProviderError>[0], 'providerId'>,
  ): ProviderError {
    return new ProviderError({
      providerId: 'cloudflare',
      ...options,
    });
  }

  private buildSafeUrl(path: string, query?: Record<string, string | number | undefined>): string {
    if (!path.startsWith('/')) {
      throw this.makeError({
        code: 'INVALID_CONFIG',
        message: 'Cloudflare API path must start with /',
      });
    }
    const url = new URL(`${CLOUDFLARE_API_BASE_URL}${path}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '') {
          url.searchParams.set(key, String(value));
        }
      }
    }
    const finalUrl = url.toString();
    if (!finalUrl.startsWith(`${CLOUDFLARE_API_BASE_URL}/`)) {
      throw this.makeError({
        code: 'INVALID_CONFIG',
        message: 'Resolved URL escaped fixed Cloudflare API origin',
      });
    }
    return finalUrl;
  }

  private mapError(
    status: number,
    errors: CloudflareApiErrorItem[],
    retryAfterMs?: number,
  ): ProviderError {
    const primaryCode = errors[0]?.code;
    const rawMessage = errors[0]?.message ?? `Cloudflare API returned HTTP ${status}`;
    const message = this.redact(rawMessage);
    const details = {
      httpStatus: status,
      cfCodes: errors.map((e) => e.code),
      unsupported: isCloudflareUnsupportedServiceError(status, errors),
    };

    if (status === 401 || primaryCode === 10000) {
      return this.makeError({
        code: 'AUTH_FAILED',
        message: 'Cloudflare API token is invalid or expired',
        retryable: false,
        details,
      });
    }

    if (status === 403 || primaryCode === 9109) {
      return this.makeError({
        code: 'PERMISSION_DENIED',
        message: `Cloudflare denied access: ${message}`,
        retryable: false,
        details,
      });
    }

    if (status === 429) {
      return this.makeError({
        code: 'RATE_LIMITED',
        message: 'Cloudflare API rate limit exceeded',
        retryable: true,
        retryAfterMs,
        details,
      });
    }

    if (status === 400 || status === 404 || primaryCode === 1003 || primaryCode === 7003) {
      return this.makeError({
        code: 'INVALID_CONFIG',
        message,
        retryable: false,
        details,
      });
    }

    if (status >= 500) {
      return this.makeError({
        code: 'UNAVAILABLE',
        message: `Cloudflare API upstream error (HTTP ${status})`,
        retryable: true,
        retryAfterMs,
        details,
      });
    }

    return this.makeError({
      code: 'UNAVAILABLE',
      message,
      retryable: false,
      details,
    });
  }

  private async request<TSchema extends z.ZodTypeAny>(
    path: string,
    resultSchema: TSchema,
    query?: Record<string, string | number | undefined>,
  ): Promise<{
    result: z.infer<TSchema>;
    resultInfo?: {
      page?: number;
      per_page?: number;
      total_pages?: number;
      total_count?: number;
      cursor?: string;
    };
  }> {
    const url = this.buildSafeUrl(path, query);
    const envelopeSchema = createCloudflareEnvelopeSchema(resultSchema);

    return this.semaphore.run(() =>
      withRateLimitRetry(
        async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), this.timeoutMs);

          let response: Response;
          try {
            response = await this.transport(url, {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${this.apiToken}`,
                Accept: 'application/json',
              },
              signal: controller.signal,
            });
          } catch (err) {
            const isAbort =
              err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
            const safeMsg = this.redact(err instanceof Error ? err.message : 'Network error');
            this.logger?.('warn', 'Cloudflare API request failed', { path, timeout: isAbort });
            throw this.makeError({
              code: 'UNAVAILABLE',
              message: isAbort
                ? `Cloudflare API request timed out after ${this.timeoutMs}ms`
                : `Unable to reach Cloudflare API: ${safeMsg}`,
              retryable: true,
            });
          } finally {
            clearTimeout(timer);
          }

          const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));

          let rawJson: unknown;
          try {
            rawJson = (await response.json()) as unknown;
          } catch {
            if (response.status === 429 || response.status >= 500) {
              throw this.mapError(response.status, [], retryAfterMs);
            }
            throw this.makeError({
              code: 'UNAVAILABLE',
              message: `Malformed non-JSON response returned by Cloudflare API (HTTP ${response.status})`,
              retryable: false,
            });
          }

          const parsedEnvelope = envelopeSchema.safeParse(rawJson);
          if (!parsedEnvelope.success) {
            // Even when result fails strict schema, extract errors[] cleanly if upstream returned an error envelope.
            const rawErrors =
              typeof rawJson === 'object' &&
              rawJson !== null &&
              'errors' in rawJson &&
              Array.isArray((rawJson as { errors?: unknown }).errors)
                ? ((rawJson as { errors: CloudflareApiErrorItem[] }).errors.filter(
                    (e) => typeof e?.code === 'number' && typeof e?.message === 'string',
                  ) ?? [])
                : [];

            if (!response.ok && rawErrors.length > 0) {
              throw this.mapError(response.status, rawErrors, retryAfterMs);
            }
            if (response.status >= 500 || response.status === 429 || response.status === 401 || response.status === 403) {
              throw this.mapError(response.status, rawErrors, retryAfterMs);
            }
            throw this.makeError({
              code: 'UNAVAILABLE',
              message: 'Unexpected payload structure returned by Cloudflare API',
              retryable: false,
            });
          }

          const envelope = parsedEnvelope.data;
          if (!response.ok || !envelope.success || envelope.result === null || envelope.result === undefined) {
            throw this.mapError(response.status, envelope.errors, retryAfterMs);
          }

          return {
            result: envelope.result as z.infer<TSchema>,
            resultInfo: envelope.result_info,
          };
        },
        {
          maxAttempts: this.maxAttempts,
          baseDelayMs: this.baseDelayMs,
          maxDelayMs: this.maxDelayMs,
          jitterRatio: this.jitterRatio,
          sleep: this.sleep,
        },
      ),
    );
  }

  async verifyToken(accountId: string, tokenType: 'user' | 'account') {
    const path =
      tokenType === 'account' ? `/accounts/${accountId}/tokens/verify` : '/user/tokens/verify';
    const { result } = await this.request(path, tokenVerifyResultSchema);
    if (result.status !== 'active') {
      throw this.makeError({
        code: 'AUTH_FAILED',
        message: `Cloudflare API token status is '${result.status}'`,
      });
    }
    if (result.expires_on) {
      const expiresMs = Date.parse(result.expires_on);
      if (!Number.isNaN(expiresMs) && expiresMs <= Date.now()) {
        throw this.makeError({
          code: 'AUTH_FAILED',
          message: 'Cloudflare API token has expired',
        });
      }
    }
    return result;
  }

  async getAccount(accountId: string) {
    const { result } = await this.request(`/accounts/${accountId}`, cloudflareAccountResultSchema);
    return result;
  }

  async listZonesPage(accountId: string, page = 1, perPage = 50) {
    return this.request('/zones', cloudflareZoneSchema.array(), {
      'account.id': accountId,
      page,
      per_page: Math.min(50, Math.max(1, perPage)),
    });
  }

  async listAllZones(accountId: string): Promise<CloudflareZone[]> {
    const collected: CloudflareZone[] = [];
    for (let page = 1; page <= MAX_PAGINATION_PAGES; page += 1) {
      const { result, resultInfo } = await this.listZonesPage(accountId, page, 50);
      collected.push(...result);
      const totalPages = resultInfo?.total_pages ?? 1;
      if (page >= totalPages || result.length === 0) {
        break;
      }
    }
    return collected;
  }

  async listDnsRecordsPage(zoneId: string, page = 1, perPage = 100) {
    return this.request(`/zones/${zoneId}/dns_records`, cloudflareDnsRecordSchema.array(), {
      page,
      per_page: Math.min(100, Math.max(1, perPage)),
    });
  }

  async listAllDnsRecordsForZone(zoneId: string): Promise<CloudflareDnsRecord[]> {
    const collected: CloudflareDnsRecord[] = [];
    for (let page = 1; page <= MAX_PAGINATION_PAGES; page += 1) {
      const { result, resultInfo } = await this.listDnsRecordsPage(zoneId, page, 100);
      collected.push(...result);
      const totalPages = resultInfo?.total_pages ?? 1;
      if (page >= totalPages || result.length === 0) {
        break;
      }
    }
    return collected;
  }

  async listWorkersScripts(accountId: string): Promise<CloudflareWorkerScript[]> {
    const { result } = await this.request(
      `/accounts/${accountId}/workers/scripts`,
      cloudflareWorkerScriptSchema.array(),
    );
    return result;
  }

  async listPagesProjectsPage(accountId: string, page = 1, perPage = DEFAULT_PAGES_PER_PAGE) {
    return this.request(
      `/accounts/${accountId}/pages/projects`,
      cloudflarePagesProjectSchema.array(),
      {
        page,
        // Cloudflare Pages Projects API rejects per_page > 10 with error code 8000024.
        per_page: Math.min(DEFAULT_PAGES_PER_PAGE, Math.max(1, perPage)),
      },
    );
  }

  async listAllPagesProjects(accountId: string): Promise<CloudflarePagesProject[]> {
    const collected: CloudflarePagesProject[] = [];
    for (let page = 1; page <= MAX_PAGINATION_PAGES; page += 1) {
      const { result, resultInfo } = await this.listPagesProjectsPage(
        accountId,
        page,
        DEFAULT_PAGES_PER_PAGE,
      );
      collected.push(...result);
      const totalPages = resultInfo?.total_pages;
      if (
        (totalPages !== undefined && page >= totalPages) ||
        (totalPages === undefined && result.length < DEFAULT_PAGES_PER_PAGE) ||
        result.length === 0
      ) {
        break;
      }
    }
    return collected;
  }

  async listR2BucketsPage(accountId: string, cursor?: string, perPage = 50) {
    return this.request(`/accounts/${accountId}/r2/buckets`, cloudflareR2BucketsResultSchema, {
      per_page: Math.min(100, Math.max(1, perPage)),
      cursor,
    });
  }

  async listAllR2Buckets(accountId: string): Promise<CloudflareR2Bucket[]> {
    const collected: CloudflareR2Bucket[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;

    for (let page = 1; page <= MAX_PAGINATION_PAGES; page += 1) {
      const { result, resultInfo } = await this.listR2BucketsPage(accountId, cursor, 50);
      collected.push(...result.buckets);
      const nextCursor = resultInfo?.cursor?.trim();
      if (!nextCursor || seenCursors.has(nextCursor) || result.buckets.length === 0) {
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    return collected;
  }
}
