import {
  ProviderError,
  type CloudProviderAdapter,
  type DiscoverResourcesOptions,
  type DiscoverResourcesPage,
  type NormalizedCloudResource,
  type ProviderHealthResult,
  type ScopeDiscoveryOutcome,
  type ScopedAccountDiscoveryResult,
  type ValidatedAccountInfo,
} from '@cloudpilot/provider-core';
import {
  decodeOffsetCursor,
  encodeOffsetCursor,
  redactString,
  sanitizeMetadata,
  type ProviderCapabilities,
  type ScopeAccessStatus,
  type ServiceScopeSummary,
} from '@cloudpilot/shared';
import { CloudflareApiClient, type CloudflareClientOptions } from './client.js';
import {
  cloudflareCredentialSchema,
  type CloudflareCredentials,
  type CloudflareDnsRecord,
  type CloudflarePagesProject,
  type CloudflareR2Bucket,
  type CloudflareWorkerScript,
  type CloudflareZone,
} from './schemas.js';

export interface CloudflareAdapterOptions {
  clientFactory?: (creds: CloudflareCredentials) => CloudflareApiClient;
  clientDefaults?: Partial<Omit<CloudflareClientOptions, 'apiToken'>>;
}

const STATIC_CLOUDFLARE_CAPABILITIES: ProviderCapabilities = {
  resources: true,
  billing: false,
  metrics: false,
  regions: true,
  pagination: true,
  readOnlyVerified: true,
  mutationsSupported: false,
  supportedResourceKinds: ['dns_zone', 'network', 'serverless_function', 'object_storage'],
};

function classifyScopeError(err: unknown): {
  status: ScopeAccessStatus;
  errorCode: string;
  errorMessage: string;
} {
  if (err instanceof ProviderError) {
    const isUnsupported = Boolean(
      (err.details as { unsupported?: unknown } | undefined)?.unsupported,
    );
    if (isUnsupported) {
      return {
        status: 'unsupported',
        errorCode: 'SERVICE_UNSUPPORTED',
        errorMessage: err.message,
      };
    }
    if (err.code === 'PERMISSION_DENIED') {
      return {
        status: 'permission_denied',
        errorCode: err.code,
        errorMessage: err.message,
      };
    }
    if (err.code === 'RATE_LIMITED' || err.code === 'UNAVAILABLE') {
      return {
        status: 'temporarily_unavailable',
        errorCode: err.code,
        errorMessage: err.message,
      };
    }
    return {
      status: 'permission_denied',
      errorCode: err.code,
      errorMessage: err.message,
    };
  }
  return {
    status: 'temporarily_unavailable',
    errorCode: 'UNAVAILABLE',
    errorMessage: err instanceof Error ? err.message : 'Service probe failed',
  };
}

function normalizeZone(accountId: string, zone: CloudflareZone): NormalizedCloudResource {
  return {
    externalId: `cf:${accountId}:zone:${zone.id}`,
    kind: 'dns_zone',
    providerResourceType: 'cloudflare.zone',
    parentExternalId: null,
    scopeKey: 'zones',
    name: zone.name,
    region: 'global',
    status: zone.paused ? 'stopped' : zone.status === 'active' ? 'active' : 'unknown',
    tags: {
      zoneType: zone.type ?? 'full',
      plan: zone.plan?.name ?? 'unknown',
    },
    metadata: sanitizeMetadata({
      zoneId: zone.id,
      zoneName: zone.name,
      cfStatus: zone.status,
      paused: zone.paused,
      planName: zone.plan?.name ?? null,
      createdOn: zone.created_on ?? null,
      modifiedOn: zone.modified_on ?? null,
    }),
  };
}

function normalizeDnsRecord(
  accountId: string,
  zone: CloudflareZone,
  record: CloudflareDnsRecord,
): NormalizedCloudResource {
  return {
    externalId: `cf:${accountId}:dns:${zone.id}:${record.id}`,
    kind: 'network',
    providerResourceType: 'cloudflare.dns_record',
    parentExternalId: `cf:${accountId}:zone:${zone.id}`,
    scopeKey: 'dns_records',
    name: `${record.name} (${record.type})`,
    region: 'global',
    status: 'active',
    tags: {
      zone: zone.name,
      recordType: record.type,
      proxied: record.proxied ? 'true' : 'false',
    },
    metadata: sanitizeMetadata({
      recordId: record.id,
      zoneId: zone.id,
      zoneName: zone.name,
      recordName: record.name,
      recordType: record.type,
      ttl: record.ttl ?? null,
      proxied: record.proxied,
      proxiable: record.proxiable,
      locked: record.locked,
      contentPreview:
        typeof record.content === 'string' ? redactString(record.content).slice(0, 120) : null,
      modifiedOn: record.modified_on ?? null,
    }),
  };
}

function normalizeWorker(
  accountId: string,
  script: CloudflareWorkerScript,
): NormalizedCloudResource {
  return {
    externalId: `cf:${accountId}:worker:${script.id}`,
    kind: 'serverless_function',
    providerResourceType: 'cloudflare.worker',
    parentExternalId: null,
    scopeKey: 'workers',
    name: script.id,
    region: 'global',
    status: 'active',
    tags: {
      usageModel: script.usage_model ?? 'standard',
    },
    metadata: sanitizeMetadata({
      scriptId: script.id,
      tag: script.tag ?? null,
      usageModel: script.usage_model ?? null,
      handlers: script.handlers ?? [],
      createdOn: script.created_on ?? null,
      modifiedOn: script.modified_on ?? null,
    }),
  };
}

function normalizePagesProject(
  accountId: string,
  project: CloudflarePagesProject,
): NormalizedCloudResource {
  const stageStatus = project.latest_deployment?.latest_stage?.status;
  return {
    externalId: `cf:${accountId}:pages:${project.id ?? project.name}`,
    kind: 'serverless_function',
    providerResourceType: 'cloudflare.pages_project',
    parentExternalId: null,
    scopeKey: 'pages',
    name: project.name,
    region: 'global',
    status: stageStatus === 'failure' ? 'degraded' : 'active',
    tags: {
      branch: project.production_branch ?? 'main',
    },
    metadata: sanitizeMetadata({
      projectId: project.id ?? project.name,
      subdomain: project.subdomain ?? null,
      domains: project.domains ?? [],
      productionBranch: project.production_branch ?? null,
      latestDeploymentId: project.latest_deployment?.id ?? null,
      latestDeploymentEnvironment: project.latest_deployment?.environment ?? null,
      latestDeploymentUrl: project.latest_deployment?.url ?? null,
      latestStageStatus: stageStatus ?? null,
      createdOn: project.created_on ?? null,
    }),
  };
}

function normalizeR2Bucket(accountId: string, bucket: CloudflareR2Bucket): NormalizedCloudResource {
  return {
    externalId: `cf:${accountId}:r2:${bucket.name}`,
    kind: 'object_storage',
    providerResourceType: 'cloudflare.r2_bucket',
    parentExternalId: null,
    scopeKey: 'r2_buckets',
    name: bucket.name,
    region: bucket.location?.toLowerCase() || 'auto',
    status: 'active',
    tags: {
      storageClass: bucket.storage_class ?? 'Standard',
    },
    metadata: sanitizeMetadata({
      bucketName: bucket.name,
      location: bucket.location ?? null,
      jurisdiction: bucket.jurisdiction ?? null,
      storageClass: bucket.storage_class ?? null,
      creationDate: bucket.creation_date ?? null,
    }),
  };
}

export class CloudflareProviderAdapter implements CloudProviderAdapter {
  readonly providerId = 'cloudflare' as const;
  readonly displayName = 'Cloudflare';
  readonly description =
    'Read-only discovery for Cloudflare zones, DNS records, Workers scripts, Pages projects, and R2 buckets.';
  readonly integrationOrder = 2;
  readonly requiresSecureSecretStore = true;
  readonly credentialSchema = cloudflareCredentialSchema;

  constructor(private readonly options: CloudflareAdapterOptions = {}) {}

  private parseCredentials(raw: Record<string, unknown>): CloudflareCredentials {
    const parsed = cloudflareCredentialSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderError({
        providerId: 'cloudflare',
        code: 'INVALID_CONFIG',
        message: parsed.error.issues[0]?.message ?? 'Invalid Cloudflare credentials',
      });
    }
    return parsed.data;
  }

  private createClient(creds: CloudflareCredentials): CloudflareApiClient {
    if (this.options.clientFactory) {
      return this.options.clientFactory(creds);
    }
    return new CloudflareApiClient({
      ...this.options.clientDefaults,
      apiToken: creds.apiToken,
    });
  }

  private async verifyAccountAccess(client: CloudflareApiClient, creds: CloudflareCredentials) {
    await client.verifyToken(creds.accountId, creds.tokenType);
    return client.getAccount(creds.accountId);
  }

  async detectCapabilities(credentials?: Record<string, unknown>): Promise<ProviderCapabilities> {
    if (!credentials) {
      return STATIC_CLOUDFLARE_CAPABILITIES;
    }

    const creds = this.parseCredentials(credentials);
    const client = this.createClient(creds);
    const [zonesProbe, workersProbe, pagesProbe, r2Probe] = await Promise.allSettled([
      client.listZonesPage(creds.accountId, 1, 1),
      client.listWorkersScripts(creds.accountId),
      client.listPagesProjectsPage(creds.accountId, 1, 1),
      client.listR2BucketsPage(creds.accountId, undefined, 1),
    ]);

    const supportedResourceKinds: ProviderCapabilities['supportedResourceKinds'] = [];
    if (zonesProbe.status === 'fulfilled') {
      supportedResourceKinds.push('dns_zone', 'network');
    }
    if (workersProbe.status === 'fulfilled' || pagesProbe.status === 'fulfilled') {
      supportedResourceKinds.push('serverless_function');
    }
    if (r2Probe.status === 'fulfilled') {
      supportedResourceKinds.push('object_storage');
    }

    return {
      ...STATIC_CLOUDFLARE_CAPABILITIES,
      supportedResourceKinds:
        supportedResourceKinds.length > 0
          ? supportedResourceKinds
          : STATIC_CLOUDFLARE_CAPABILITIES.supportedResourceKinds,
    };
  }

  async validateCredentials(credentials: Record<string, unknown>): Promise<ValidatedAccountInfo> {
    const creds = this.parseCredentials(credentials);
    const client = this.createClient(creds);
    const account = await this.verifyAccountAccess(client, creds);
    const checkedAt = new Date().toISOString();

    const scopeSummaries: ServiceScopeSummary[] = [
      {
        scopeKey: 'account',
        displayName: 'Account Metadata',
        status: 'authorized',
        resourceCount: 1,
        lastCheckedAt: checkedAt,
        lastSyncedAt: checkedAt,
        stale: false,
      },
    ];

    let firstZoneId: string | undefined;
    try {
      const z = await client.listZonesPage(creds.accountId, 1, 1);
      firstZoneId = z.result[0]?.id;
      scopeSummaries.push({
        scopeKey: 'zones',
        displayName: 'Zones',
        status: 'authorized',
        resourceCount: z.resultInfo?.total_count ?? z.result.length,
        lastCheckedAt: checkedAt,
        lastSyncedAt: null,
        stale: false,
      });
    } catch (err) {
      const mapped = classifyScopeError(err);
      scopeSummaries.push({
        scopeKey: 'zones',
        displayName: 'Zones',
        status: mapped.status,
        resourceCount: 0,
        lastCheckedAt: checkedAt,
        lastSyncedAt: null,
        errorCode: mapped.errorCode,
        errorMessage: mapped.errorMessage,
        stale: false,
      });
    }

    if (firstZoneId) {
      try {
        const dns = await client.listDnsRecordsPage(firstZoneId, 1, 1);
        scopeSummaries.push({
          scopeKey: 'dns_records',
          displayName: 'DNS Records',
          status: 'authorized',
          resourceCount: dns.resultInfo?.total_count ?? dns.result.length,
          lastCheckedAt: checkedAt,
          lastSyncedAt: null,
          stale: false,
        });
      } catch (err) {
        const mapped = classifyScopeError(err);
        scopeSummaries.push({
          scopeKey: 'dns_records',
          displayName: 'DNS Records',
          status: mapped.status,
          resourceCount: 0,
          lastCheckedAt: checkedAt,
          lastSyncedAt: null,
          errorCode: mapped.errorCode,
          errorMessage: mapped.errorMessage,
          stale: false,
        });
      }
    } else {
      const zonesScope = scopeSummaries.find((s) => s.scopeKey === 'zones');
      scopeSummaries.push({
        scopeKey: 'dns_records',
        displayName: 'DNS Records',
        status: zonesScope?.status === 'authorized' ? 'unknown' : (zonesScope?.status ?? 'unknown'),
        resourceCount: 0,
        lastCheckedAt: checkedAt,
        lastSyncedAt: null,
        errorMessage:
          zonesScope?.status === 'authorized'
            ? 'No zones discovered yet to verify DNS record access'
            : zonesScope?.errorMessage,
        stale: false,
      });
    }

    const otherServices: Array<{
      scopeKey: string;
      displayName: string;
      probe: () => Promise<number>;
    }> = [
      {
        scopeKey: 'workers',
        displayName: 'Workers Scripts',
        probe: async () => (await client.listWorkersScripts(creds.accountId)).length,
      },
      {
        scopeKey: 'pages',
        displayName: 'Pages Projects',
        probe: async () => {
          const p = await client.listPagesProjectsPage(creds.accountId, 1, 1);
          return p.resultInfo?.total_count ?? p.result.length;
        },
      },
      {
        scopeKey: 'r2_buckets',
        displayName: 'R2 Buckets',
        probe: async () => {
          const b = await client.listR2BucketsPage(creds.accountId, undefined, 1);
          return b.result.buckets.length;
        },
      },
    ];

    for (const svc of otherServices) {
      try {
        const count = await svc.probe();
        scopeSummaries.push({
          scopeKey: svc.scopeKey,
          displayName: svc.displayName,
          status: 'authorized',
          resourceCount: count,
          lastCheckedAt: checkedAt,
          lastSyncedAt: null,
          stale: false,
        });
      } catch (err) {
        const mapped = classifyScopeError(err);
        scopeSummaries.push({
          scopeKey: svc.scopeKey,
          displayName: svc.displayName,
          status: mapped.status,
          resourceCount: 0,
          lastCheckedAt: checkedAt,
          lastSyncedAt: null,
          errorCode: mapped.errorCode,
          errorMessage: mapped.errorMessage,
          stale: false,
        });
      }
    }

    const capabilities = await this.detectCapabilities(credentials);

    return {
      externalAccountId: account.id.toLowerCase(),
      accountLabel: account.name,
      capabilities,
      metadata: sanitizeMetadata({
        accountName: account.name,
        accountType: account.type ?? 'standard',
        tokenType: creds.tokenType,
        enforceTwoFactor: account.settings?.enforce_twofactor ?? null,
        readOnlyVerified: true,
        scopeStatuses: scopeSummaries,
      }),
    };
  }

  async discoverScopedResources(
    credentials: Record<string, unknown>,
  ): Promise<ScopedAccountDiscoveryResult> {
    const creds = this.parseCredentials(credentials);
    const client = this.createClient(creds);
    const checkedAt = new Date().toISOString();

    // Account-level auth or access failure aborts the sync without clearing prior inventory.
    const account = await this.verifyAccountAccess(client, creds);

    const scopes: ScopeDiscoveryOutcome[] = [
      {
        scopeKey: 'account',
        displayName: 'Account Metadata',
        status: 'authorized',
        resources: [],
        checkedAt,
      },
    ];

    let discoveredZones: CloudflareZone[] = [];
    let zonesStatus: ScopeAccessStatus = 'authorized';
    let zonesError: { code?: string; message?: string } = {};

    try {
      discoveredZones = await client.listAllZones(creds.accountId);
      scopes.push({
        scopeKey: 'zones',
        displayName: 'Zones',
        status: 'authorized',
        resources: discoveredZones.map((zone) => normalizeZone(creds.accountId, zone)),
        checkedAt,
      });
    } catch (err) {
      const mapped = classifyScopeError(err);
      zonesStatus = mapped.status;
      zonesError = { code: mapped.errorCode, message: mapped.errorMessage };
      scopes.push({
        scopeKey: 'zones',
        displayName: 'Zones',
        status: mapped.status,
        resources: [],
        errorCode: mapped.errorCode,
        errorMessage: mapped.errorMessage,
        checkedAt,
      });
    }

    if (zonesStatus !== 'authorized') {
      scopes.push({
        scopeKey: 'dns_records',
        displayName: 'DNS Records',
        status: zonesStatus,
        resources: [],
        errorCode: zonesError.code,
        errorMessage: zonesError.message ?? 'Skipped DNS discovery because Zones scope was unavailable',
        checkedAt,
      });
    } else if (discoveredZones.length === 0) {
      scopes.push({
        scopeKey: 'dns_records',
        displayName: 'DNS Records',
        status: 'authorized',
        resources: [],
        checkedAt,
      });
    } else {
      const dnsResources: NormalizedCloudResource[] = [];
      let dnsFailure: { status: ScopeAccessStatus; code: string; message: string } | null = null;

      for (const zone of discoveredZones) {
        try {
          const records = await client.listAllDnsRecordsForZone(zone.id);
          for (const rec of records) {
            dnsResources.push(normalizeDnsRecord(creds.accountId, zone, rec));
          }
        } catch (err) {
          const mapped = classifyScopeError(err);
          dnsFailure = {
            status: mapped.status,
            code: mapped.errorCode,
            message: mapped.errorMessage,
          };
          break;
        }
      }

      if (dnsFailure) {
        scopes.push({
          scopeKey: 'dns_records',
          displayName: 'DNS Records',
          status: dnsFailure.status,
          resources: [],
          errorCode: dnsFailure.code,
          errorMessage: dnsFailure.message,
          checkedAt,
        });
      } else {
        scopes.push({
          scopeKey: 'dns_records',
          displayName: 'DNS Records',
          status: 'authorized',
          resources: dnsResources,
          checkedAt,
        });
      }
    }

    const accountServices: Array<{
      scopeKey: string;
      displayName: string;
      run: () => Promise<NormalizedCloudResource[]>;
    }> = [
      {
        scopeKey: 'workers',
        displayName: 'Workers Scripts',
        run: async () =>
          (await client.listWorkersScripts(creds.accountId)).map((script) =>
            normalizeWorker(creds.accountId, script),
          ),
      },
      {
        scopeKey: 'pages',
        displayName: 'Pages Projects',
        run: async () =>
          (await client.listAllPagesProjects(creds.accountId)).map((project) =>
            normalizePagesProject(creds.accountId, project),
          ),
      },
      {
        scopeKey: 'r2_buckets',
        displayName: 'R2 Buckets',
        run: async () =>
          (await client.listAllR2Buckets(creds.accountId)).map((bucket) =>
            normalizeR2Bucket(creds.accountId, bucket),
          ),
      },
    ];

    for (const svc of accountServices) {
      try {
        const resources = await svc.run();
        scopes.push({
          scopeKey: svc.scopeKey,
          displayName: svc.displayName,
          status: 'authorized',
          resources,
          checkedAt,
        });
      } catch (err) {
        const mapped = classifyScopeError(err);
        scopes.push({
          scopeKey: svc.scopeKey,
          displayName: svc.displayName,
          status: mapped.status,
          resources: [],
          errorCode: mapped.errorCode,
          errorMessage: mapped.errorMessage,
          checkedAt,
        });
      }
    }

    return {
      scopes,
      accountMetadata: sanitizeMetadata({
        accountName: account.name,
        accountType: account.type ?? 'standard',
        tokenType: creds.tokenType,
        enforceTwoFactor: account.settings?.enforce_twofactor ?? null,
        readOnlyVerified: true,
      }),
      capabilities: STATIC_CLOUDFLARE_CAPABILITIES,
    };
  }

  async discoverResources(
    credentials: Record<string, unknown>,
    options: DiscoverResourcesOptions,
  ): Promise<DiscoverResourcesPage> {
    const scoped = await this.discoverScopedResources(credentials);
    const all = scoped.scopes.flatMap((scope) => scope.resources);
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = decodeOffsetCursor(options.cursor);
    const slice = all.slice(offset, offset + limit);
    const nextOffset = offset + slice.length;
    return {
      resources: slice,
      nextCursor: nextOffset < all.length ? encodeOffsetCursor(nextOffset) : null,
    };
  }

  async healthCheck(credentials: Record<string, unknown>): Promise<ProviderHealthResult> {
    const checkedAt = new Date().toISOString();
    try {
      const creds = this.parseCredentials(credentials);
      const client = this.createClient(creds);
      const account = await this.verifyAccountAccess(client, creds);
      return {
        healthy: true,
        status: 'connected',
        message: `Verified read-only access to Cloudflare account ${account.name}`,
        checkedAt,
      };
    } catch (err) {
      if (err instanceof ProviderError) {
        return {
          healthy: false,
          status:
            err.code === 'AUTH_FAILED'
              ? 'disconnected'
              : err.code === 'PERMISSION_DENIED'
                ? 'permission_denied'
                : 'error',
          message: err.message,
          checkedAt,
        };
      }
      return {
        healthy: false,
        status: 'error',
        message: 'Cloudflare health check failed',
        checkedAt,
      };
    }
  }
}
