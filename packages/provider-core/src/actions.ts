import { createHash } from 'node:crypto';
import {
  AppError, actionParams, previewSchema, riskLevel,
  type ActionDescriptor, type ActionInput, type ActionName, type ActionParams, type OperationPolicy,
  type OperationPreview, type Protection, type CloudResourceStatus, type ProviderId,
} from '@cloudpilot/shared';

export type Configuration = Record<string, unknown>;
export interface ManagedResource {
  id: string; externalId: string; kind: string; providerId: ProviderId; status: CloudResourceStatus;
  region: string; name: string; tags: Record<string, string>; metadata: Configuration;
}
export interface ActionDefinition extends ActionDescriptor {
  supports(resource: ManagedResource): boolean;
  propose(resource: ManagedResource, params: ActionParams): Configuration;
}
export interface ManagementIdentity {
  externalAccountId: string; version: number; expiresAt: string; workspaceId: string; accountId: string;
}
export interface Execution {
  operationId: string; action: ActionName; params: ActionParams; preview: OperationPreview;
  resource: ManagedResource; attempt: number; signal: AbortSignal;
}
export interface ManagementAdapter {
  definitions: readonly ActionDefinition[];
  issue(identity: ManagementIdentity): Record<string, unknown>;
  authorize(identity: ManagementIdentity, credential: Record<string, unknown>): boolean;
  execute(input: Execution, credential: Record<string, unknown>): Promise<Configuration>;
  verify(input: Execution, observed: Configuration): Promise<boolean>;
}
export interface EvaluationContext {
  workspaceId: string; accountId: string; externalAccountId: string; resource: ManagedResource;
  inventoryVersion: number; version: number; policy: OperationPolicy; protection: Protection;
  revisions: string[]; dependencies: { id: string; status: string }[]; members: number;
  requester: string; owner: boolean; sourceProduction: boolean;
}

export function reject(message: string, statusCode = 409): never {
  throw new AppError({ code: statusCode === 403 ? 'FORBIDDEN' : statusCode === 400 ? 'VALIDATION_ERROR' :
    statusCode === 404 ? 'NOT_FOUND' : 'CONFLICT', message, statusCode });
}

export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : v,
  )).digest('hex');
}

export function descriptor(d: ActionDefinition): ActionDescriptor {
  const { id, label, risk, cost, downtime } = d;
  return { id, label, risk, cost, downtime };
}

// Explicit acceptance gate. Registering another inventory adapter cannot open an execution path.
export function eligible(adapter: ManagementAdapter | undefined, ctx: EvaluationContext, now = new Date()) {
  const { resource: r, policy: p, protection: protection } = ctx;
  if (!adapter || r.providerId !== 'mock') return [];
  const hour = now.getUTCHours();
  const inWindow = p.windowStart < p.windowEnd ? hour >= p.windowStart && hour < p.windowEnd :
    hour >= p.windowStart || hour < p.windowEnd;
  if (!inWindow || !p.enabled || p.blockedProviders.includes(r.providerId) ||
      p.blockedAccounts.includes(ctx.accountId) || protection.locked ||
      (p.productionLocked && (ctx.sourceProduction || protection.environment === 'production')) ||
      ctx.dependencies.some(dep => dep.status !== 'active')) return [];
  return adapter.definitions.filter(d =>
    d.id !== 'create' && d.id !== 'delete' && d.risk !== 'critical' &&
    !p.blockedActions.includes(d.id) && d.supports(r));
}

export function previewAction(adapter: ManagementAdapter | undefined, ctx: EvaluationContext,
  input: ActionInput, now = new Date()): OperationPreview {
  const def = eligible(adapter, ctx, now).find(d => d.id === input.action);
  if (!def || input.resourceId !== ctx.resource.id) return reject('Action unavailable under current state or policy', 403);
  const validated = actionParams.safeParse(input.params);
  if (!validated.success) return reject('Invalid operation parameters', 400);
  const params = validated.data;
  const env = ctx.sourceProduction ? 'production' : ctx.protection.environment;
  const risk = env === 'production' ? 'high' : def.risk;
  const levels = riskLevel.options;
  const high = risk === 'high';
  const requiresApproval = high || ctx.protection.requireApproval ||
    levels.indexOf(risk) >= levels.indexOf(ctx.policy.approvalFrom);
  const independent = requiresApproval && ctx.members > 1;
  if (requiresApproval && !independent && !ctx.owner) return reject('Owner approval required', 403);
  const before = { status: ctx.resource.status, ...ctx.resource.metadata };
  const after = def.propose(ctx.resource, params);
  const warnings = ['Simulation only. No live infrastructure will change.'];
  if (def.downtime) warnings.push('Service interruption expected.');
  if (def.cost) warnings.push('Equivalent real infrastructure may incur charges. No price estimate is available.');
  if (env === 'production') warnings.push('Production protection applies.');
  const plan = { action: descriptor(def), risk, environment: env, requiresApproval, independent,
    freshLogin: high && !independent, warnings, before, after, version: ctx.version,
    approvalMinutes: ctx.policy.approvalMinutes };
  return previewSchema.parse({ ...plan, fingerprint: digest({ ctx, params, plan }) });
}
