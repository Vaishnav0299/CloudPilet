import { AppError } from '@cloudpilot/shared';
import { parseSecretRef } from './ref.js';
import type { RealProviderReadiness, SecretStore, SecretStoreHealth } from './types.js';

/**
 * Test-only secret store so unit and API integration suites can run without OpenBao.
 */
export class InMemorySecretStore implements SecretStore {
  private readonly store = new Map<string, string>();

  async putSecret(secretRef: string, payload: Record<string, unknown>): Promise<void> {
    parseSecretRef(secretRef);
    this.store.set(secretRef, JSON.stringify(payload));
  }

  async getSecret(secretRef: string): Promise<Record<string, unknown>> {
    parseSecretRef(secretRef);
    const raw = this.store.get(secretRef);
    if (!raw) {
      throw new AppError({
        code: 'SECRET_STORE_ERROR',
        statusCode: 404,
        message: 'Referenced credential was not found',
      });
    }
    return JSON.parse(raw) as Record<string, unknown>;
  }

  async deleteSecret(secretRef: string): Promise<void> {
    parseSecretRef(secretRef);
    this.store.delete(secretRef);
  }

  async healthCheck(): Promise<SecretStoreHealth> {
    return {
      healthy: true,
      initialized: true,
      sealed: false,
      backend: 'memory',
      mode: 'memory',
      tlsEnabled: false,
    };
  }

  async getRealProviderReadiness(): Promise<RealProviderReadiness> {
    return {
      ready: false,
      mode: 'memory',
      tlsEnabled: false,
      rootTokenProhibitedOk: false,
      reason: 'InMemorySecretStore is restricted to unit tests and cannot store real provider credentials',
    };
  }

  async assertRuntimePolicy(): Promise<void> {
    // Test store has no external vault policy enforcement.
  }
}
