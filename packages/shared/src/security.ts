import { providerIdSchema } from './schemas.js';
import { z } from 'zod';
export const severities = ['critical', 'high', 'medium', 'low', 'informational'] as const;
export type Severity = (typeof severities)[number];
export const findingStates = [
  'open',
  'acknowledged',
  'review',
  'accepted',
  'false_positive',
  'resolved',
] as const;
export type FindingState = (typeof findingStates)[number];
export const assessmentScenarios = ['mixed', 'compliant', 'missing', 'partial', 'denied', 'failure'] as const;
export type SecurityScenario = (typeof assessmentScenarios)[number];
export const securityKinds = [
  'compute_instance',
  'object_storage',
  'database',
  'network',
  'identity',
  'unsupported',
] as const;
export type SecurityKind = (typeof securityKinds)[number];
export const controlStates = ['passed', 'failed', 'unknown', 'not_applicable', 'not_evaluated'] as const;
export type ControlState = (typeof controlStates)[number];
export const securityPolicy = z
  .object({
    restrictPublic: z.boolean(),
    requireEncryption: z.boolean(),
    requireBackups: z.boolean(),
    requireMonitoring: z.boolean(),
    requireEnvironment: z.boolean(),
    expiryDays: z.number().int().min(1).max(90),
    threshold: z.enum(severities),
  })
  .strict();
export type SecurityPolicy = z.infer<typeof securityPolicy>;
export const defaultSecurityPolicy: SecurityPolicy = {
  restrictPublic: true,
  requireEncryption: true,
  requireBackups: true,
  requireMonitoring: true,
  requireEnvironment: true,
  expiryDays: 30,
  threshold: 'high',
};
export const securityWeights: Record<Severity, number> = {
  critical: 10,
  high: 7,
  medium: 4,
  low: 2,
  informational: 1,
};
export type SecurityEvidence = { field: string; value: boolean | number | null; expected: boolean | number };
export interface SecurityCheck {
  ruleId: string;
  version: number;
  title: string;
  description: string;
  severity: Severity;
  state: ControlState;
  evidence: SecurityEvidence;
  guidance: string;
  control: string;
  manual: boolean;
  simulated: true;
}
export function posture(checks: Pick<SecurityCheck, 'state' | 'severity'>[], complete: boolean) {
  const counts = { passed: 0, failed: 0, unknown: 0, not_applicable: 0, not_evaluated: 0 };
  let total = 0,
    passed = 0;
  for (const c of checks) {
    counts[c.state]++;
    if (c.state === 'passed' || c.state === 'failed') total += securityWeights[c.severity];
    if (c.state === 'passed') passed += securityWeights[c.severity];
  }
  const applicable = checks.length - counts.not_applicable;
  const evaluated = counts.passed + counts.failed;
  const coverage = applicable ? Math.floor((evaluated * 100) / applicable) : null;
  return {
    ...counts,
    applicable,
    evaluated,
    coverage,
    score:
      complete && total > 0 && coverage !== null && coverage >= 80
        ? Math.floor((passed * 100) / total)
        : null,
  };
}
const id = z.string().min(1).max(128);
export const assessmentJob = z.object({ workspaceId: id, accountId: id, runId: z.string().uuid() }).strict();
export type AssessmentJob = z.infer<typeof assessmentJob>;
export const assessmentRequest = z
  .object({ accountId: id, scenario: z.enum(assessmentScenarios).default('mixed') })
  .strict();
export const scheduleRequest = assessmentRequest.extend({
  hours: z.union([z.literal(0), z.number().int().min(1).max(168)]),
});
export const securityFilter = z
  .object({
    accountId: id.optional(),
    provider: providerIdSchema.optional(),
    kind: z.enum(securityKinds).optional(),
    severity: z.enum(severities).optional(),
    status: z.enum(findingStates).optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    size: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
export const reviewReason = z.enum([
  'documented_business_need',
  'temporary_migration',
  'compensating_control',
  'fixture_mismatch',
  'investigating',
]);
export const exceptionRequest = z
  .object({ findingId: z.string().uuid(), reason: reviewReason, days: z.number().int().min(1).max(90) })
  .strict();
export const findingReview = z
  .object({ status: z.enum(['review', 'false_positive', 'open']), reason: reviewReason })
  .strict();
export const framework = 'CloudPilot technical controls 1.0';
export interface SecurityIdentity {
  name: 'sandbox-operator' | 'sandbox-reader';
  role: 'administrator' | 'reader';
  permissions: 'all_mock_actions' | 'read_inventory';
  privileged: boolean;
  mfa: boolean | null;
  lastUsedDays: number | null;
  ageDays: number | null;
  expiresDays: number | null;
}
export interface SecurityAsset {
  id: string;
  kind: SecurityKind;
  externalId: string;
}
export interface AssessmentScope {
  workspaceId: string;
  accountId: string;
  assets: SecurityAsset[];
  scenario: SecurityScenario;
}
export type SecurityProposal = {
  findingId: string;
  resourceId: string | null;
  guidance: string;
  action: 'snapshot' | null;
  benefit: string;
  downtime: string;
  cost: string;
  dependencies: string;
  risk: string;
  permission: string;
  approval: string;
  advisoryOnly: true;
  evidence: SecurityEvidence;
};
