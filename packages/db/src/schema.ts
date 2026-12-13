import type {
  ActionName, ActionParams, OperationPreview, OperationState, OperationPolicy, Protection,
  CloudAccountStatus,
  CloudResourceKind,
  CloudResourceStatus,
  ProviderCapabilities,
  ProviderId,
  ServiceScopeSummary,
} from '@cloudpilot/shared';
import {
  type AnyPgColumn, foreignKey, primaryKey, serial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    activeOrganizationId: text('active_organization_id'),
  },
  (table) => [index('session_user_id_idx').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('account_user_id_idx').on(table.userId)],
);

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  metadata: text('metadata'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});

export const memberships = pgTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('viewer'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('memberships_workspace_user_uidx').on(table.workspaceId, table.userId),
    index('memberships_user_id_idx').on(table.userId),
  ],
);

export const invitations = pgTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    inviterId: text('inviter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('invitations_workspace_id_idx').on(table.workspaceId)],
);

export const cloudAccounts = pgTable(
  'cloud_accounts',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    providerId: text('provider_id').$type<ProviderId>().notNull(),
    displayName: text('display_name').notNull(),
    externalAccountId: text('external_account_id').notNull(),
    status: text('status').$type<CloudAccountStatus>().notNull().default('connected'),
    secretRef: text('secret_ref').notNull(),
    capabilities: jsonb('capabilities').$type<ProviderCapabilities>().notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    credentialVersion: integer('credential_version').notNull().default(1),
    scopeStatuses: jsonb('scope_statuses').$type<ServiceScopeSummary[]>().notNull().default([]),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastSyncStatus: text('last_sync_status').$type<'succeeded' | 'failed'>(),
    lastErrorCode: text('last_error_code'),
    lastErrorMessage: text('last_error_message'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('account_workspace_id').on(table.workspaceId, table.id),
    uniqueIndex('cloud_accounts_workspace_provider_external_uidx').on(
      table.workspaceId,
      table.providerId,
      table.externalAccountId,
    ),
    index('cloud_accounts_workspace_id_idx').on(table.workspaceId),
  ],
);

export const cloudResources = pgTable(
  'cloud_resources',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    cloudAccountId: text('cloud_account_id')
      .notNull()
      .references(() => cloudAccounts.id, { onDelete: 'cascade' }),
    providerId: text('provider_id').$type<ProviderId>().notNull(),
    externalId: text('external_id').notNull(),
    kind: text('kind').$type<CloudResourceKind>().notNull(),
    providerResourceType: text('provider_resource_type'),
    parentExternalId: text('parent_external_id'),
    scopeKey: text('scope_key'),
    name: text('name').notNull(),
    region: text('region').notNull(),
    status: text('status').$type<CloudResourceStatus>().notNull(),
    tags: jsonb('tags').$type<Record<string, string>>().notNull().default({}),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('resource_workspace_account_id').on(table.workspaceId, table.cloudAccountId, table.id),
    uniqueIndex('cloud_resources_account_external_uidx').on(
      table.cloudAccountId,
      table.externalId,
    ),
    index('cloud_resources_workspace_kind_status_idx').on(
      table.workspaceId,
      table.kind,
      table.status,
    ),
    index('cloud_resources_account_scope_idx').on(table.cloudAccountId, table.scopeKey),
    index('cloud_resources_workspace_provider_type_idx').on(
      table.workspaceId,
      table.providerId,
      table.providerResourceType,
    ),
  ],
);

export const syncRuns = pgTable(
  'sync_runs',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    cloudAccountId: text('cloud_account_id')
      .notNull()
      .references(() => cloudAccounts.id, { onDelete: 'cascade' }),
    jobId: text('job_id'),
    trigger: text('trigger').$type<'onboarding' | 'manual' | 'scheduled'>().notNull(),
    status: text('status')
      .$type<'queued' | 'running' | 'succeeded' | 'failed'>()
      .notNull()
      .default('queued'),
    discoveredCount: integer('discovered_count').notNull().default(0),
    createdCount: integer('created_count').notNull().default(0),
    updatedCount: integer('updated_count').notNull().default(0),
    deletedCount: integer('deleted_count').notNull().default(0),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    credentialVersion: integer('credential_version').notNull().default(1),
    serviceResults: jsonb('service_results').$type<ServiceScopeSummary[]>().notNull().default([]),
    correlationId: text('correlation_id').notNull(),
    triggeredBy: text('triggered_by').references(() => user.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('sync_runs_workspace_created_idx').on(table.workspaceId, table.createdAt),
    index('sync_runs_account_created_idx').on(table.cloudAccountId, table.createdAt),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    actorUserId: text('actor_user_id').references(() => user.id, { onDelete: 'set null' }),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    outcome: text('outcome').$type<'success' | 'denied' | 'failure'>().notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_logs_workspace_created_idx').on(table.workspaceId, table.createdAt),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    requestHash: text('request_hash').notNull(),
    statusCode: integer('status_code').notNull(),
    responseBody: jsonb('response_body').$type<unknown>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('idempotency_keys_scope_uidx').on(
      table.workspaceId,
      table.method,
      table.path,
      table.key,
    ),
  ],
);


// Composite foreign keys make the workspace part of every management lookup.
const workspaceKey = () => text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' });
const created = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull();
const scopedAccount = () => ({ workspaceId: workspaceKey(), accountId: text('account_id').notNull() });
const scopedResource = () => ({ ...scopedAccount(), resourceId: text('resource_id').notNull() });
type TextKey = AnyPgColumn;
const accountFK = (t: { workspaceId: TextKey; accountId: TextKey }) => foreignKey({
  columns: [t.workspaceId, t.accountId], foreignColumns: [cloudAccounts.workspaceId, cloudAccounts.id],
}).onDelete('cascade');
const resourceFK = (t: { workspaceId: TextKey; accountId: TextKey; resourceId: TextKey }) => foreignKey({
  columns: [t.workspaceId, t.accountId, t.resourceId],
  foreignColumns: [cloudResources.workspaceId, cloudResources.cloudAccountId, cloudResources.id],
}).onDelete('cascade');

export const accountCredentialRefs = pgTable('account_credential_refs', {
  ...scopedAccount(), secretRef: text('secret_ref'), version: integer('version').notNull(),
  inventoryVersion: integer('inventory_version').notNull(), enabled: boolean('enabled').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, t => [primaryKey({ columns: [t.workspaceId, t.accountId] }), accountFK(t)]);

export const operationPolicies = pgTable('operation_policies', {
  workspaceId: workspaceKey().primaryKey(), policy: jsonb('policy').$type<OperationPolicy>().notNull(),
  revision: text('revision').notNull(),
});
export const resourceProtections = pgTable('resource_protections', {
  ...scopedResource(), protection: jsonb('protection').$type<Protection>().notNull(), revision: text('revision').notNull(),
}, t => [primaryKey({ columns: [t.workspaceId, t.resourceId] }), resourceFK(t)]);
export const resourceDependencies = pgTable('resource_dependencies', {
  ...scopedResource(), dependencyId: text('dependency_id').notNull(),
}, t => [
  primaryKey({ columns: [t.workspaceId, t.resourceId, t.dependencyId] }), resourceFK(t),
  foreignKey({ columns: [t.workspaceId, t.accountId, t.dependencyId],
    foreignColumns: [cloudResources.workspaceId, cloudResources.cloudAccountId, cloudResources.id] }).onDelete('cascade'),
]);

export const resourceOperations = pgTable('resource_operations', {
  id: text('id').primaryKey(), ...scopedResource(), provider: text('provider').notNull(),
  resourceName: text('resource_name').notNull(), requestedBy: text('requested_by').notNull().references(() => user.id),
  action: text('action').$type<ActionName>().notNull(), params: jsonb('params').$type<ActionParams>().notNull(),
  preview: jsonb('preview').$type<OperationPreview>().notNull(),
  status: text('status').$type<OperationState>().notNull(), errorCode: text('error_code'),
  requestHash: text('request_hash').notNull(), idempotencyKey: text('idempotency_key').notNull(),
  costConfirmed: boolean('cost_confirmed').notNull(), credentialVersion: integer('credential_version').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: created(), updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  accountFK(t), resourceFK(t), uniqueIndex('op_workspace_id').on(t.workspaceId, t.id),
  uniqueIndex('op_request_key').on(t.workspaceId, t.requestedBy, t.idempotencyKey),
  index('op_workspace_history').on(t.workspaceId, t.createdAt), index('op_resource_history').on(t.resourceId, t.createdAt),
  index('op_status_age').on(t.status, t.updatedAt),
]);

const child = () => ({ workspaceId: workspaceKey(), operationId: text('operation_id').notNull() });
const operationFK = (t: { workspaceId: TextKey; operationId: TextKey }) => foreignKey({
  columns: [t.workspaceId, t.operationId], foreignColumns: [resourceOperations.workspaceId, resourceOperations.id],
}).onDelete('cascade');
export const operationEvents = pgTable('operation_events', {
  ...child(), id: serial('id').primaryKey(), status: text('status').$type<OperationState>().notNull(),
  actor: text('actor'), code: text('code'), createdAt: created(),
}, t => [operationFK(t), index('operation_events_order').on(t.operationId, t.id)]);
export const operationAttempts = pgTable('operation_attempts', {
  ...child(), id: serial('id').primaryKey(), phase: text('phase').notNull(),
  result: text('result').notNull(), createdAt: created(),
}, t => [operationFK(t), index('operation_attempts_order').on(t.operationId, t.id)]);
export const operationApprovals = pgTable('operation_approvals', {
  ...child(), actor: text('actor').notNull().references(() => user.id),
  fingerprint: text('fingerprint').notNull(), decision: text('decision').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(), createdAt: created(),
}, t => [operationFK(t), primaryKey({ columns: [t.operationId] })]);
export const resourceLocks = pgTable('resource_locks', {
  ...scopedResource(), operationId: text('operation_id').notNull(), createdAt: created(),
}, t => [resourceFK(t), operationFK(t), primaryKey({ columns: [t.workspaceId, t.resourceId] }),
  uniqueIndex('op_account_limit').on(t.workspaceId, t.accountId), uniqueIndex('op_lock_owner').on(t.operationId)]);
export const resourceSnapshots = pgTable('resource_snapshots', {
  ...scopedResource(), operationId: text('operation_id').notNull(), createdAt: created(),
  configuration: jsonb('configuration').$type<Record<string, unknown>>().notNull(),
}, t => [resourceFK(t), operationFK(t), primaryKey({ columns: [t.operationId] }),
  index('op_snapshot_resource').on(t.resourceId, t.createdAt)]);
export const operationOutbox = pgTable('operation_outbox', {
  ...child(), attempts: integer('attempts').notNull().default(0), dead: boolean('dead').notNull().default(false),
  nextAt: timestamp('next_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [operationFK(t), primaryKey({ columns: [t.operationId] }), index('op_delivery_due').on(t.dead, t.nextAt)]);

export const schema = {
  accountCredentialRefs, operationPolicies, resourceProtections, resourceDependencies, resourceOperations,
  operationEvents, operationAttempts, operationApprovals, resourceLocks, resourceSnapshots, operationOutbox,
  user,
  session,
  account,
  verification,
  workspaces,
  memberships,
  invitations,
  cloudAccounts,
  cloudResources,
  syncRuns,
  auditLogs,
  idempotencyKeys,
};
