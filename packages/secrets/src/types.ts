export type SecretStoreSecurityMode = 'dev' | 'hardened' | 'memory';

export interface SecretStoreHealth {
  healthy: boolean;
  initialized?: boolean;
  sealed?: boolean;
  backend: 'openbao' | 'memory';
  mode?: SecretStoreSecurityMode;
  tlsEnabled?: boolean;
}

export interface RealProviderReadiness {
  ready: boolean;
  mode: SecretStoreSecurityMode;
  tlsEnabled: boolean;
  rootTokenProhibitedOk: boolean;
  reason?: string;
}

export interface SecretStore {
  putSecret(secretRef: string, payload: Record<string, unknown>): Promise<void>;
  getSecret(secretRef: string): Promise<Record<string, unknown>>;
  deleteSecret(secretRef: string): Promise<void>;
  healthCheck(): Promise<SecretStoreHealth>;
  getRealProviderReadiness(): Promise<RealProviderReadiness>;
  assertRuntimePolicy(): Promise<void>;
}
