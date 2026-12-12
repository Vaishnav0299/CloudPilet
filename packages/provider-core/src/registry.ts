import { AppError, type ProviderCapabilities, type ProviderDescriptorDto, type ProviderId } from '@cloudpilot/shared';
import type { CloudProviderAdapter } from './types.js';

interface PlannedProviderMeta {
  providerId: ProviderId;
  displayName: string;
  description: string;
  integrationOrder: number;
}

const PLANNED_PROVIDERS: PlannedProviderMeta[] = [
  {
    providerId: 'cloudflare',
    displayName: 'Cloudflare',
    description: 'Read-only DNS zones, Workers, and R2 inventory (scheduled for Phase 2).',
    integrationOrder: 2,
  },
  {
    providerId: 'supabase',
    displayName: 'Supabase',
    description: 'Read-only projects, databases, and storage inventory (scheduled for Phase 3).',
    integrationOrder: 3,
  },
  {
    providerId: 'aws',
    displayName: 'AWS',
    description: 'Read-only multi-region IAM role discovery (scheduled for Phase 4).',
    integrationOrder: 4,
  },
  {
    providerId: 'digitalocean',
    displayName: 'DigitalOcean',
    description: 'Read-only Droplets, Managed Databases, and Spaces (scheduled for Phase 4).',
    integrationOrder: 5,
  },
  {
    providerId: 'azure',
    displayName: 'Microsoft Azure',
    description: 'Read-only subscription resource discovery (scheduled for Phase 4).',
    integrationOrder: 6,
  },
  {
    providerId: 'gcp',
    displayName: 'Google Cloud',
    description: 'Read-only project resource discovery (scheduled for Phase 4).',
    integrationOrder: 7,
  },
];

const UNIMPLEMENTED_CAPABILITIES: ProviderCapabilities = {
  resources: false,
  billing: false,
  metrics: false,
  regions: false,
  pagination: false,
  readOnlyVerified: false,
  mutationsSupported: false,
  supportedResourceKinds: [],
};

export class ProviderRegistry {
  private readonly adapters = new Map<ProviderId, CloudProviderAdapter>();

  register(adapter: CloudProviderAdapter): void {
    if (this.adapters.has(adapter.providerId)) {
      throw new AppError({
        code: 'CONFLICT',
        statusCode: 409,
        message: `Provider adapter already registered: ${adapter.providerId}`,
      });
    }
    this.adapters.set(adapter.providerId, adapter);
  }

  get(providerId: ProviderId): CloudProviderAdapter {
    const adapter = this.adapters.get(providerId);
    if (!adapter) {
      throw new AppError({
        code: 'VALIDATION_ERROR',
        statusCode: 400,
        message: `Provider '${providerId}' is not currently enabled`,
      });
    }
    return adapter;
  }

  has(providerId: ProviderId): boolean {
    return this.adapters.has(providerId);
  }

  async listDescriptors(): Promise<ProviderDescriptorDto[]> {
    const enabledDescriptors = await Promise.all(
      Array.from(this.adapters.values()).map(async (adapter) => ({
        providerId: adapter.providerId,
        displayName: adapter.displayName,
        description: adapter.description,
        integrationOrder: adapter.integrationOrder,
        enabled: true,
        requiresSecureSecretStore: Boolean(adapter.requiresSecureSecretStore),
        capabilities: await adapter.detectCapabilities(),
      })),
    );

    const planned = PLANNED_PROVIDERS.filter((item) => !this.adapters.has(item.providerId)).map(
      (item): ProviderDescriptorDto => ({
        providerId: item.providerId,
        displayName: item.displayName,
        description: item.description,
        integrationOrder: item.integrationOrder,
        enabled: false,
        capabilities: UNIMPLEMENTED_CAPABILITIES,
      }),
    );

    return [...enabledDescriptors, ...planned].sort(
      (a, b) => a.integrationOrder - b.integrationOrder,
    );
  }
}
