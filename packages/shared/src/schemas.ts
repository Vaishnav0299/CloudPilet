import { z } from 'zod';
import { WORKSPACE_ROLES } from './rbac.js';

export const providerIdSchema = z.enum([
  'mock',
  'cloudflare',
  'supabase',
  'aws',
  'digitalocean',
  'vercel',
  'azure',
  'gcp',
  'oracle',
  'hetzner',
]);

export type ProviderId = z.infer<typeof providerIdSchema>;

export const cloudAccountStatusSchema = z.enum([
  'connected',
  'disconnected',
  'permission_denied',
  'syncing',
  'error',
]);

export type CloudAccountStatus = z.infer<typeof cloudAccountStatusSchema>;

export const cloudResourceKindSchema = z.enum([
  'compute_instance',
  'database',
  'object_storage',
  'network',
  'dns_zone',
  'serverless_function',
  'application_hosting',
  'message_queue',
  'block_storage',
  'firewall',
  'container',
  'kubernetes',
  'load_balancer',
  'public_ip',
  'unknown',
]);

export type CloudResourceKind = z.infer<typeof cloudResourceKindSchema>;

export const cloudResourceStatusSchema = z.enum([
  'active',
  'degraded',
  'stopped',
  'error',
  'deleted_upstream',
  'unknown',
]);

export type CloudResourceStatus = z.infer<typeof cloudResourceStatusSchema>;

export const providerCapabilitiesSchema = z.object({
  resources: z.boolean(),
  billing: z.boolean(),
  metrics: z.boolean(),
  regions: z.boolean(),
  pagination: z.boolean(),
  readOnlyVerified: z.boolean(),
  mutationsSupported: z.boolean(),
  supportedResourceKinds: z.array(cloudResourceKindSchema),
});

export type ProviderCapabilities = z.infer<typeof providerCapabilitiesSchema>;

export const onboardCloudAccountSchema = z.object({
  providerId: providerIdSchema,
  displayName: z.string().trim().min(2).max(80),
  credentials: z.record(z.string(), z.unknown()),
  config: z.record(z.string(), z.unknown()).optional(),
});

export type OnboardCloudAccountInput = z.infer<typeof onboardCloudAccountSchema>;

export const reconnectCloudAccountSchema = z.object({
  credentials: z.record(z.string(), z.unknown()),
  config: z.record(z.string(), z.unknown()).optional(),
});

export type ReconnectCloudAccountInput = z.infer<typeof reconnectCloudAccountSchema>;

export const updateMemberRoleSchema = z.object({
  role: z.enum(WORKSPACE_ROLES),
});

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(64),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9-]+$/, 'Slug may only contain lowercase letters, numbers, and hyphens'),
});

export const addMemberByEmailSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(['admin', 'operator', 'viewer']),
});

export interface CloudAccountDto {
  id: string;
  workspaceId: string;
  providerId: ProviderId;
  displayName: string;
  externalAccountId: string;
  status: CloudAccountStatus;
  hasSecretRef: boolean;
  capabilities: ProviderCapabilities;
  metadata: Record<string, unknown>;
  lastSyncedAt: string | null;
  lastSyncStatus: 'succeeded' | 'failed' | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  isStale: boolean;
  resourceCount?: number;
  credentialVersion?: number;
  scopeStatuses?: ServiceScopeSummary[];
  hasPartialSync?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryGroup {
  cloudAccountId: string;
  providerId: ProviderId;
  kind: CloudResourceKind;
  resourceType: string | null;
  region: string;
  status: CloudResourceStatus;
  count: number;
}

export interface CloudResourceDto {
  id: string;
  workspaceId: string;
  cloudAccountId: string;
  cloudAccountName: string;
  providerId: ProviderId;
  externalId: string;
  kind: CloudResourceKind;
  name: string;
  region: string;
  status: CloudResourceStatus;
  tags: Record<string, string>;
  metadata: Record<string, unknown>;
  providerResourceType?: string | null;
  providerStatus?: string | null;
  capabilities?: { inspect: boolean; readOnly: boolean };
  lastSyncedAt?: string | null;
  consoleUrl?: string | null;
  parentExternalId?: string | null;
  scopeKey?: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  deletedAt: string | null;
  isStale: boolean;
}

export interface SyncRunDto {
  id: string;
  workspaceId: string;
  cloudAccountId: string;
  cloudAccountName: string;
  providerId: ProviderId;
  jobId: string | null;
  trigger: 'onboarding' | 'manual' | 'scheduled';
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  discoveredCount: number;
  createdCount: number;
  updatedCount: number;
  deletedCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  correlationId: string;
  credentialVersion?: number;
  serviceResults?: ServiceScopeSummary[];
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface AuditLogDto {
  id: string;
  workspaceId: string | null;
  actorUserId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  outcome: 'success' | 'denied' | 'failure';
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WorkspaceMemberDto {
  id: string;
  workspaceId: string;
  userId: string;
  name: string;
  email: string;
  role: (typeof WORKSPACE_ROLES)[number];
  createdAt: string;
}

export const scopeAccessStatusSchema = z.enum([
  'authorized',
  'permission_denied',
  'unsupported',
  'temporarily_unavailable',
  'unknown',
]);
export type ScopeAccessStatus = z.infer<typeof scopeAccessStatusSchema>;

export interface ServiceScopeSummary {
  scopeKey: string;
  displayName: string;
  status: ScopeAccessStatus;
  resourceCount: number;
  lastCheckedAt: string;
  lastSyncedAt: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  stale: boolean;
}

export interface ProviderDescriptorDto {
  providerId: ProviderId;
  displayName: string;
  description: string;
  integrationOrder: number;
  enabled: boolean;
  requiresSecureSecretStore?: boolean;
  secretsReady?: boolean;
  unavailableReason?: string;
  capabilities: ProviderCapabilities;
}

export const cloudSyncJobPayloadSchema = z
  .object({
    syncRunId: z.string().min(1),
    workspaceId: z.string().min(1),
    cloudAccountId: z.string().min(1),
    correlationId: z.string().min(1),
    trigger: z.enum(['onboarding', 'manual', 'scheduled']),
    credentialVersion: z.number().int().min(1).optional(),
  })
  .strict();

export type CloudSyncJobPayload = z.infer<typeof cloudSyncJobPayloadSchema>;
