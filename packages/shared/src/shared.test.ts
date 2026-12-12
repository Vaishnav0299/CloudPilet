import { describe, expect, it } from 'vitest';
import {
  cloudSyncJobPayloadSchema,
  decodeOffsetCursor,
  encodeOffsetCursor,
  hasPermission,
  isWorkspaceRole,
  redactSensitive,
  redactString,
  sanitizeMetadata,
} from './index.js';

describe('shared RBAC and sanitization', () => {
  it('enforces least-privilege permissions per workspace role', () => {
    expect(hasPermission('owner', 'workspace:delete')).toBe(true);
    expect(hasPermission('admin', 'cloud_account:onboard')).toBe(true);
    expect(hasPermission('admin', 'workspace:delete')).toBe(false);
    expect(hasPermission('operator', 'cloud_account:sync')).toBe(true);
    expect(hasPermission('operator', 'cloud_account:onboard')).toBe(false);
    expect(hasPermission('viewer', 'resource:read')).toBe(true);
    expect(hasPermission('viewer', 'cloud_account:sync')).toBe(false);
    expect(hasPermission('viewer', 'audit_log:read')).toBe(false);
    expect(isWorkspaceRole('operator')).toBe(true);
    expect(isWorkspaceRole('superadmin')).toBe(false);
  });

  it('redacts sensitive fields, embedded bearer tokens, headers, and errors without mutating input', () => {
    const input = {
      region: 'us-east-1',
      apiToken: 'secret-token-123',
      nested: {
        clientSecret: 'xyz',
        engine: 'postgres',
        diagnostic: 'Upstream failed with Bearer cf_tok_987654321 and X-Vault-Token: hvs.CAESIJ1234567890',
        cause: new Error('Request to https://api.example.com?api_token=secret999 failed'),
      },
    };
    const sanitized = sanitizeMetadata(input);
    expect(sanitized).toEqual({
      region: 'us-east-1',
      apiToken: '[REDACTED]',
      nested: {
        clientSecret: '[REDACTED]',
        engine: 'postgres',
        diagnostic: 'Upstream failed with Bearer [REDACTED] and X-Vault-Token: [REDACTED]',
        cause: {
          name: 'Error',
          message: 'Request to https://api.example.com?api_token=[REDACTED] failed',
        },
      },
    });
    expect(redactString('Leak raw_cf_secret_value_abc', ['raw_cf_secret_value_abc'])).toBe(
      'Leak [REDACTED]',
    );
    expect(input.apiToken).toBe('secret-token-123');
    expect(redactSensitive(null)).toBeNull();
  });

  it('rejects unknown or secret fields on BullMQ queue job payloads', () => {
    expect(() =>
      cloudSyncJobPayloadSchema.parse({
        syncRunId: 'sync_1',
        workspaceId: 'ws_1',
        cloudAccountId: 'acc_1',
        correlationId: 'corr_1',
        trigger: 'manual',
        apiToken: 'must-never-enter-queue',
      }),
    ).toThrow();
  });

  it('encodes and decodes offset pagination cursors safely', () => {
    const cursor = encodeOffsetCursor(50);
    expect(decodeOffsetCursor(cursor)).toBe(50);
    expect(decodeOffsetCursor('invalid-cursor')).toBe(0);
    expect(decodeOffsetCursor(undefined)).toBe(0);
  });
});
