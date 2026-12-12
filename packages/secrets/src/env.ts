import { AppError } from '@cloudpilot/shared';
import type { OpenBaoConfig } from './openbao.js';
import type { SecretStoreSecurityMode } from './types.js';

export interface OpenBaoEnvInput {
  OPENBAO_ADDR?: string;
  OPENBAO_TOKEN?: string;
  OPENBAO_ROLE_ID?: string;
  OPENBAO_SECRET_ID?: string;
  OPENBAO_SECURITY_MODE?: string;
  OPENBAO_CACERT?: string;
}

const DEV_DEFAULT_TOKEN = 'cloudpilot-dev-root-token';

export function openBaoConfigFromEnv(env: OpenBaoEnvInput = process.env): OpenBaoConfig {
  const modeRaw = (env.OPENBAO_SECURITY_MODE ?? 'dev').trim().toLowerCase();
  if (modeRaw !== 'dev' && modeRaw !== 'hardened') {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      statusCode: 500,
      message: `Invalid OPENBAO_SECURITY_MODE '${env.OPENBAO_SECURITY_MODE}'; expected 'dev' or 'hardened'`,
    });
  }
  const securityMode: Exclude<SecretStoreSecurityMode, 'memory'> = modeRaw;
  const address = env.OPENBAO_ADDR?.trim() || 'http://127.0.0.1:8200';
  const roleId = env.OPENBAO_ROLE_ID?.trim() || undefined;
  const secretId = env.OPENBAO_SECRET_ID?.trim() || undefined;
  const explicitToken = env.OPENBAO_TOKEN?.trim() || undefined;
  const caCertPath = env.OPENBAO_CACERT?.trim() || undefined;

  if ((roleId && !secretId) || (!roleId && secretId)) {
    throw new AppError({
      code: 'SECRET_STORE_ERROR',
      statusCode: 500,
      message: 'Both OPENBAO_ROLE_ID and OPENBAO_SECRET_ID must be configured together',
    });
  }

  if (securityMode === 'hardened') {
    if (!(roleId && secretId) && !explicitToken) {
      throw new AppError({
        code: 'SECURE_SECRETS_REQUIRED',
        statusCode: 503,
        message:
          'Hardened OpenBao mode requires OPENBAO_ROLE_ID + OPENBAO_SECRET_ID or a scoped non-root OPENBAO_TOKEN',
      });
    }
    return {
      address,
      roleId,
      secretId,
      token: roleId && secretId ? undefined : explicitToken,
      securityMode,
      caCertPath,
    };
  }

  return {
    address,
    roleId,
    secretId,
    token: roleId && secretId ? undefined : (explicitToken ?? DEV_DEFAULT_TOKEN),
    securityMode: 'dev',
    caCertPath,
  };
}
