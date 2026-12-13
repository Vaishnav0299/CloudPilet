import { z } from 'zod';

export const operationState = z.enum([
  'requested', 'validating', 'awaiting_approval', 'approved', 'queued', 'running',
  'verifying', 'succeeded', 'failed', 'rejected', 'expired', 'cancelled', 'unknown',
]);
export type OperationState = z.infer<typeof operationState>;
export const riskLevel = z.enum(['low', 'medium', 'high', 'critical']);
export const environment = z.enum(['development', 'staging', 'production']);
export const actionName = z.enum(['start', 'stop', 'restart', 'resize', 'snapshot', 'dns_update', 'create', 'delete']);
export type ActionName = z.infer<typeof actionName>;
export const simulation = z.enum(['normal', 'permission_denied', 'timeout', 'rate_limited', 'outage', 'interrupted', 'unknown']);
export const actionParams = z.object({
  size: z.enum(['small', 'medium', 'large']).optional(),
  address: z.string().ip({ version: 'v4' }).optional(),
  simulation: simulation.default('normal'),
}).strict();
export type ActionParams = z.infer<typeof actionParams>;
export const previewInput = z.object({
  resourceId: z.string().min(1).max(128), action: actionName, params: actionParams,
}).strict();
export type ActionInput = z.infer<typeof previewInput>;
export const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const requestInput = previewInput.extend({
  fingerprint: hashSchema, confirmed: z.literal(true), costConfirmed: z.boolean().default(false),
});
export const decisionInput = z.object({ fingerprint: hashSchema, confirmed: z.literal(true) }).strict();
export const operationJob = z.object({ operationId: z.string().uuid(), workspaceId: z.string().min(1) }).strict();

export const policySchema = z.object({
  enabled: z.boolean().default(true),
  blockedProviders: z.array(z.string().min(1).max(48)).max(32).default([]),
  blockedAccounts: z.array(z.string().min(1).max(128)).max(250).default([]),
  blockedActions: z.array(actionName).max(8).default([]),
  productionLocked: z.boolean().default(true),
  approvalFrom: riskLevel.default('high'),
  approvalMinutes: z.number().int().min(1).max(60).default(15),
  windowStart: z.number().int().min(0).max(23).default(0),
  windowEnd: z.number().int().min(1).max(24).default(24),
}).strict().refine(p => p.windowStart !== p.windowEnd, 'Empty maintenance window');
export type OperationPolicy = z.infer<typeof policySchema>;
export const protectionSchema = z.object({
  environment, locked: z.boolean(), requireApproval: z.boolean(), deleteProtected: z.literal(true),
}).strict();
export type Protection = z.infer<typeof protectionSchema>;
export const accessInput = z.object({
  mode: z.enum(['enable', 'rotate', 'disable', 'revoke']),
  expectedVersion: z.number().int().nonnegative(),
}).strict();
export const actionDescriptor = z.object({
  id: actionName, label: z.string(), risk: riskLevel, downtime: z.boolean(), cost: z.boolean(),
});
export type ActionDescriptor = z.infer<typeof actionDescriptor>;
export const previewSchema = z.object({
  fingerprint: hashSchema, risk: riskLevel, action: actionDescriptor,
  before: z.record(z.unknown()), after: z.record(z.unknown()),
  warnings: z.array(z.string()), requiresApproval: z.boolean(), independent: z.boolean(),
  freshLogin: z.boolean(), environment, version: z.number(), approvalMinutes: z.number(),
});
export type OperationPreview = z.infer<typeof previewSchema>;
export const operationDto = z.object({
  id: z.string(), workspaceId: z.string(), accountId: z.string(), resourceId: z.string(),
  provider: z.string(), resourceName: z.string(), action: actionName, status: operationState,
  requestedBy: z.string(), params: actionParams, preview: previewSchema,
  createdAt: z.string(), updatedAt: z.string(), expiresAt: z.string(), errorCode: z.string().nullable(),
});
export type OperationDto = z.infer<typeof operationDto>;
export type OperationEvent = { status: OperationState; code: string | null; actor: string | null; createdAt: string };
export type AccessDto = { enabled: boolean; version: number; accountId: string; supported: boolean;
  ready: boolean; expiresAt: string | null };
export type ResourceActions = { actions: ActionDescriptor[]; reason: string | null; protection: Protection;
  dependencies: string[]; history: OperationDto[] };
