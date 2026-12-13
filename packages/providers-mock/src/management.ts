import { randomUUID } from 'node:crypto';
import {
  digest, ProviderError, reject, type ActionDefinition, type ManagedResource, type ManagementAdapter,
} from '@cloudpilot/provider-core';

const configuration = (r: ManagedResource) => ({ ...r.metadata, status: r.status });
const compute = (r: ManagedResource) => r.kind === 'compute_instance';
const active = (r: ManagedResource) => compute(r) && r.status === 'active';
const definitions: ActionDefinition[] = [
  { id: 'start', label: 'Start server', risk: 'low', cost: true, downtime: false,
    supports: r => compute(r) && r.status === 'stopped', propose: r => ({ ...configuration(r), status: 'active' }) },
  { id: 'stop', label: 'Stop server', risk: 'high', cost: false, downtime: true, supports: active,
    propose: r => ({ ...configuration(r), status: 'stopped' }) },
  { id: 'restart', label: 'Restart server', risk: 'medium', cost: false, downtime: true, supports: active,
    propose: r => ({ ...configuration(r), restartCount: Number(r.metadata.restartCount ?? 0) + 1 }) },
  { id: 'resize', label: 'Resize server', risk: 'high', cost: true, downtime: true,
    supports: r => compute(r) && ['active','stopped'].includes(r.status),
    propose: (r, p) => {
      if (!p.size || p.size === r.metadata.instanceType) return reject('Select a different supported size', 400);
      const vcpus = { small: 1, medium: 2, large: 4 }[p.size];
      return { ...configuration(r), instanceType: p.size, vcpus, memoryGb: 2 * vcpus };
    } },
  { id: 'snapshot', label: 'Create snapshot', risk: 'low', cost: true, downtime: false,
    supports: r => (compute(r) || r.kind === 'database') && ['active','stopped'].includes(r.status),
    propose: r => ({ ...configuration(r), snapshotCount: Number(r.metadata.snapshotCount ?? 0) + 1 }) },
  { id: 'dns_update', label: 'Update mock DNS', risk: 'high', cost: false, downtime: true,
    supports: r => r.kind === 'dns_zone' && r.status === 'active',
    propose: (r, p) => {
      if (!p.address || p.address === r.metadata.address) return reject('Enter a different IPv4 address', 400);
      return { ...configuration(r), address: p.address };
    } },
  // Harness-only simulations. The engine rejects both regardless of policy.
  { id: 'create', label: 'Simulate creation', risk: 'critical', cost: true, downtime: false,
    supports: () => true, propose: r => ({ ...configuration(r), created: true }) },
  { id: 'delete', label: 'Simulate deletion', risk: 'critical', cost: false, downtime: true,
    supports: () => true, propose: r => ({ ...configuration(r), status: 'deleted_upstream' }) },
];

export const mockManagement: ManagementAdapter = {
  definitions: definitions.map(d => ({
    ...d, propose(r, p) {
      if ((d.id !== 'resize' && p.size !== undefined) || (d.id !== 'dns_update' && p.address !== undefined)) {
        return reject('Parameters do not match this action', 400);
      }
      return d.propose(r, p);
    },
  })),
  issue(identity) {
    return { ...identity, token: randomUUID(), scope: 'mock:operate' };
  },
  authorize(identity, credential) {
    return typeof credential.token === 'string' && credential.token.length === 36 &&
      credential.scope === 'mock:operate' && Date.parse(identity.expiresAt) > Date.now() &&
      Object.entries(identity).every(([k, v]) => credential[k] === v);
  },
  async execute(input) {
    const { simulation } = input.params;
    if (simulation === 'permission_denied') throw new ProviderError({
      providerId: 'mock', code: 'PERMISSION_DENIED', message: 'Scope denied' });
    if (simulation === 'rate_limited' && input.attempt === 1) throw new ProviderError({
      providerId: 'mock', code: 'RATE_LIMITED', message: 'No request accepted', retryAfterMs: 100 });
    if (simulation === 'outage') throw new ProviderError({
      providerId: 'mock', code: 'UNAVAILABLE', message: 'Provider offline', retryable: false });
    if (simulation === 'timeout') await new Promise<void>((_, reject) =>
      input.signal.addEventListener('abort', () => reject(new Error('Timeout')), { once: true }));
    if (simulation === 'unknown') throw new Error('No receipt available');
    const definition = definitions.find(d => d.id === input.action);
    if (!definition?.supports(input.resource)) return reject('Unexpected resource state');
    return { ...definition.propose(input.resource, input.params), operationId: input.operationId };
  },
  async verify(input, observed) {
    const { operationId, ...state } = observed;
    return operationId === input.operationId && digest(state) === digest(input.preview.after);
  },
};
