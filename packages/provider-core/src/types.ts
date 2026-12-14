import type {
  CloudResourceKind,
  CloudResourceStatus,
  ProviderCapabilities,
  ProviderId,
  ScopeAccessStatus,
} from '@cloudpilot/shared';
import { sanitizeMetadata } from '@cloudpilot/shared';
import type { z } from 'zod';

export type ProviderErrorCode =
  | 'AUTH_FAILED'
  | 'PERMISSION_DENIED'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'INVALID_CONFIG'
  | 'UNKNOWN';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly providerId: ProviderId;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly details?: Record<string, unknown>;

  constructor(options: {
    code: ProviderErrorCode;
    providerId: ProviderId;
    message: string;
    retryable?: boolean;
    retryAfterMs?: number;
    details?: Record<string, unknown>;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = 'ProviderError';
    this.code = options.code;
    this.providerId = options.providerId;
    this.retryable =
      options.retryable ?? (options.code === 'RATE_LIMITED' || options.code === 'UNAVAILABLE');
    this.retryAfterMs = options.retryAfterMs;
    this.details = options.details ? sanitizeMetadata(options.details) : undefined;
  }
}

export interface ValidatedAccountInfo {
  externalAccountId: string;
  accountLabel?: string;
  capabilities: ProviderCapabilities;
  metadata: Record<string, unknown>;
}

export interface NormalizedCloudResource {
  externalId: string;
  kind: CloudResourceKind;
  name: string;
  region: string;
  status: CloudResourceStatus;
  tags: Record<string, string>;
  metadata: Record<string, unknown>;
  providerResourceType?: string;
  parentExternalId?: string | null;
  scopeKey?: string;
}

export interface ScopeDiscoveryOutcome {
  scopeKey: string;
  displayName: string;
  status: ScopeAccessStatus;
  resources: NormalizedCloudResource[];
  errorCode?: string;
  errorMessage?: string;
  checkedAt: string;
}

export interface ScopedAccountDiscoveryResult {
  scopes: ScopeDiscoveryOutcome[];
  accountMetadata?: Record<string, unknown>;
  capabilities?: ProviderCapabilities;
}

export interface DiscoverResourcesOptions {
  cursor?: string;
  limit?: number;
  config?: Record<string, unknown>;
  attempt?: number;
}

export interface DiscoverResourcesPage {
  resources: NormalizedCloudResource[];
  nextCursor: string | null;
}

export interface ProviderHealthResult {
  healthy: boolean;
  status: 'connected' | 'disconnected' | 'permission_denied' | 'error';
  message?: string;
  checkedAt: string;
}

export interface CloudProviderAdapter {
  readonly security?: import('./security.js').SecurityAdapter;
  readonly monitoring?: import('./monitoring.js').MonitoringAdapter;
  readonly billing?: import('./billing.js').BillingAdapter;
  readonly management?: import('./actions.js').ManagementAdapter;
  readonly providerId: ProviderId;
  readonly displayName: string;
  readonly description: string;
  readonly integrationOrder: number;
  /** Real providers must be rejected when hardened TLS + non-root OpenBao is unavailable. */
  readonly requiresSecureSecretStore?: boolean;
  readonly credentialSchema: z.ZodTypeAny;
  readonly configSchema?: z.ZodTypeAny;

  detectCapabilities(
    credentials?: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Promise<ProviderCapabilities>;

  validateCredentials(
    credentials: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Promise<ValidatedAccountInfo>;

  discoverResources(
    credentials: Record<string, unknown>,
    options: DiscoverResourcesOptions,
  ): Promise<DiscoverResourcesPage>;

  discoverScopedResources?(
    credentials: Record<string, unknown>,
    options: DiscoverResourcesOptions,
  ): Promise<ScopedAccountDiscoveryResult>;

  healthCheck(
    credentials: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Promise<ProviderHealthResult>;
}
