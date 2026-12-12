import type { Database } from '@cloudpilot/db';
import type { ProviderRegistry } from '@cloudpilot/provider-core';
import type { SecretStore } from '@cloudpilot/secrets';
import type { WorkspaceRole } from '@cloudpilot/shared';
import type { AuthInstance } from './auth.js';
import type { ApiConfig } from './config.js';
import type { SyncQueueProducer } from './queue.js';

export interface AuthUserContext {
  id: string;
  email: string;
  name: string;
}

export interface WorkspaceContext {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role: WorkspaceRole;
}

export interface AppDeps {
  db: Database;
  auth: AuthInstance;
  secretStore: SecretStore;
  registry: ProviderRegistry;
  syncQueue: SyncQueueProducer;
  config: ApiConfig;
}

export interface AppEnv {
  Variables: {
    correlationId: string;
    authUser: AuthUserContext;
    sessionId: string;
    workspace: WorkspaceContext;
  };
}
