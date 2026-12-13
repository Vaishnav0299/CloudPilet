import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  CERTS_DIR,
  POLICIES_DIR,
  REPO_ROOT,
  SECURE_ADDR,
  SECRETS_DIR,
  ensureDir,
  findOpenSsl,
  tlsRequest,
} from './tls-http.mjs';

function ensureTlsCertificates() {
  ensureDir(CERTS_DIR);
  const caKey = resolve(CERTS_DIR, 'ca.key');
  const caCert = resolve(CERTS_DIR, 'ca.crt');
  const serverKey = resolve(CERTS_DIR, 'server.key');
  const serverCsr = resolve(CERTS_DIR, 'server.csr');
  const serverCert = resolve(CERTS_DIR, 'server.crt');
  const extFile = resolve(CERTS_DIR, 'server.ext');

  if (existsSync(caCert) && existsSync(serverCert) && existsSync(serverKey)) {
    return caCert;
  }

  const openssl = findOpenSsl();
  execFileSync(
    openssl,
    ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '825', '-nodes', '-keyout', caKey, '-out', caCert, '-subj', '/CN=CloudPilot OpenBao Local CA'],
    { stdio: 'ignore' },
  );

  writeFileSync(
    extFile,
    [
      'authorityKeyIdentifier=keyid,issuer',
      'basicConstraints=CA:FALSE',
      'keyUsage=digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      'subjectAltName=DNS:localhost,DNS:openbao-secure,IP:127.0.0.1',
    ].join('\n'),
  );

  execFileSync(
    openssl,
    ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', serverKey, '-out', serverCsr, '-subj', '/CN=openbao-secure'],
    { stdio: 'ignore' },
  );

  execFileSync(
    openssl,
    ['x509', '-req', '-in', serverCsr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', serverCert, '-days', '825', '-sha256', '-extfile', extFile],
    { stdio: 'ignore' },
  );

  try {
    chmodSync(caKey, 0o600);
    chmodSync(serverKey, 0o640);
    chmodSync(serverCert, 0o644);
    chmodSync(caCert, 0o644);
  } catch {
    // Windows NTFS ignores POSIX mode bits cleanly
  }

  return caCert;
}

async function waitForTlsHealth() {
  for (let i = 0; i < 40; i++) {
    try {
      const resp = await tlsRequest('/v1/sys/health');
      if ([200, 429, 472, 473, 501, 503].includes(resp.status)) {
        return resp;
      }
    } catch {
      // Wait for OpenBao TLS listener to finish booting
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error(`Timed out waiting for hardened OpenBao TLS listener at ${SECURE_ADDR}`);
}

async function main() {
  ensureDir(SECRETS_DIR);
  const caCert = ensureTlsCertificates();

  const up = spawnSync(
    'docker',
    ['compose', '-p', 'cloudpilot-secure', '-f', 'docker-compose.secure.yml', 'up', '-d'],
    {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    },
  );
  if (up.status !== 0) {
    throw new Error('Failed to start cloudpilot-openbao-secure via docker-compose.secure.yml');
  }

  await waitForTlsHealth();

  const initPath = resolve(SECRETS_DIR, 'init.json');
  const initStatus = await tlsRequest('/v1/sys/init');
  const initJson = initStatus.json();

  let initMaterial;
  if (!initStatus.ok || typeof initJson?.initialized !== 'boolean') {
    throw new Error('Cannot confirm OpenBao initialization status');
  }
  if (!initJson.initialized) {
    if (existsSync(initPath)) {
      throw new Error('Existing operator material belongs to another storage instance');
    }
    const initResp = await tlsRequest('/v1/sys/init', {
      method: 'PUT',
      body: JSON.stringify({
        secret_shares: 3,
        secret_threshold: 2,
      }),
    });
    if (!initResp.ok) {
      throw new Error(`OpenBao operator init failed (HTTP ${initResp.status}): ${initResp.text()}`);
    }
    initMaterial = initResp.json();
    writeFileSync(initPath, JSON.stringify(initMaterial, null, 2), { mode: 0o600 });
    console.log(`Initialized persistent OpenBao (3 shares, threshold 2). Saved operator material to ${initPath}`);
  } else {
    if (!existsSync(initPath)) {
      throw new Error(`OpenBao is already initialized, but ${initPath} was not found.`);
    }
    initMaterial = JSON.parse(readFileSync(initPath, 'utf8'));
  }

  // Ensure unsealed
  const health = await tlsRequest('/v1/sys/health');
  const healthJson = health.json();
  if (healthJson?.sealed) {
    const keys = initMaterial.keys_base64 ?? initMaterial.keys ?? [];
    for (const key of keys) {
      const unsealResp = await tlsRequest('/v1/sys/unseal', {
        method: 'PUT',
        body: JSON.stringify({ key }),
      });
      const unsealBody = unsealResp.json();
      if (unsealBody && unsealBody.sealed === false) {
        break;
      }
    }
  }

  // Wait until post-unseal setup finishes and OpenBao reports active 200 OK
  for (let i = 0; i < 30; i++) {
    const postUnseal = await tlsRequest('/v1/sys/health');
    if (postUnseal.status === 200) {
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  const bootstrapToken = initMaterial.root_token;
  if (!bootstrapToken) {
    throw new Error('Missing bootstrap root_token in operator init material.');
  }

  // Enable KV v2 at secret/ if not present
  const mountsResp = await tlsRequest('/v1/sys/mounts', { token: bootstrapToken });
  const mounts = mountsResp.json() ?? {};
  const mountTable = mounts.data ?? mounts;
  if (!mountTable['secret/']) {
    const mountCreate = await tlsRequest('/v1/sys/mounts/secret', {
      method: 'POST',
      token: bootstrapToken,
      body: JSON.stringify({
        type: 'kv',
        options: { version: '2' },
        description: 'CloudPilot workspace cloud account credentials',
      }),
    });
    if (!mountCreate.ok) {
      throw new Error(
        `Failed to mount secret KV v2 (HTTP ${mountCreate.status}): ${mountCreate.text()}`,
      );
    }
    // A new mount can return 404 or 5xx until its first initialization finishes.
    for (let attempt = 1; attempt <= 15; attempt++) {
      const retention = await tlsRequest('/v1/secret/config', {
        method: 'POST',
        token: bootstrapToken,
        body: JSON.stringify({ max_versions: 1 }),
      });
      if (retention.ok) break;
      if (attempt === 15 || retention.status === 403) {
        throw new Error(`Failed to set KV version retention (HTTP ${retention.status})`);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  // Apply least-privilege HCL policies
  const apiPolicy = readFileSync(resolve(POLICIES_DIR, 'api-policy.hcl'), 'utf8');
  const workerPolicy = readFileSync(resolve(POLICIES_DIR, 'worker-policy.hcl'), 'utf8');

  for (const [name, policy] of [
    ['cloudpilot-api', apiPolicy],
    ['cloudpilot-worker', workerPolicy],
    ['cloudpilot-operations', readFileSync(resolve(POLICIES_DIR, 'operations-policy.hcl'), 'utf8')],
  ]) {
    const resp = await tlsRequest(`/v1/sys/policies/acl/${name}`, {
      method: 'PUT',
      token: bootstrapToken,
      body: JSON.stringify({ policy }),
    });
    if (!resp.ok) {
      throw new Error(`Failed to write OpenBao policy '${name}' (HTTP ${resp.status})`);
    }
  }

  // Enable AppRole auth and provision separate roles for API and Worker
  const authResp = await tlsRequest('/v1/sys/auth', { token: bootstrapToken });
  const authJson = authResp.json() ?? {};
  const authMethods = authJson.data ?? authJson;
  if (!authMethods['approle/']) {
    const enableAppRole = await tlsRequest('/v1/sys/auth/approle', {
      method: 'POST',
      token: bootstrapToken,
      body: JSON.stringify({ type: 'approle' }),
    });
    if (!enableAppRole.ok) {
      throw new Error(`Failed to enable AppRole auth (HTTP ${enableAppRole.status})`);
    }
  }

  const roleAssignments = [
    { role: 'cloudpilot-api', policy: 'cloudpilot-api', outFile: 'api.env' },
    { role: 'cloudpilot-worker', policy: 'cloudpilot-worker', outFile: 'worker.env' },
    { role: 'cloudpilot-operations', policy: 'cloudpilot-operations', outFile: 'operations.env' },
  ];

  for (const item of roleAssignments) {
    const createRole = await tlsRequest(`/v1/auth/approle/role/${item.role}`, {
      method: 'POST',
      token: bootstrapToken,
      body: JSON.stringify({
        token_policies: [item.policy],
        token_ttl: '1h',
        token_max_ttl: '24h',
        secret_id_ttl: '0',
      }),
    });
    if (!createRole.ok) {
      throw new Error(`Failed to configure AppRole '${item.role}' (HTTP ${createRole.status})`);
    }

    const roleIdResp = await tlsRequest(`/v1/auth/approle/role/${item.role}/role-id`, {
      token: bootstrapToken,
    });
    const secretIdResp = await tlsRequest(`/v1/auth/approle/role/${item.role}/secret-id`, {
      method: 'POST',
      token: bootstrapToken,
      body: JSON.stringify({}),
    });
    const roleId = roleIdResp.json()?.data?.role_id;
    const secretId = secretIdResp.json()?.data?.secret_id;
    if (!roleId || !secretId) {
      throw new Error(`Incomplete AppRole credentials returned for '${item.role}'`);
    }

    const envLines = [
      `# Generated runtime OpenBao AppRole config for ${item.role} (non-root least privilege)`,
      `OPENBAO_ADDR=${SECURE_ADDR}`,
      `OPENBAO_SECURITY_MODE=hardened`,
      `OPENBAO_CACERT=${caCert}`,
      `OPENBAO_ROLE_ID=${roleId}`,
      `OPENBAO_SECRET_ID=${secretId}`,
      '',
    ].join('\n');
    writeFileSync(resolve(SECRETS_DIR, item.outFile), envLines, { mode: 0o600 });
  }

  console.log(
    `Hardened OpenBao ready at ${SECURE_ADDR}. Runtime AppRole env files written to ${SECRETS_DIR} (non-root only).`,
  );
}

main().catch((err) => {
  console.error('Hardened OpenBao bootstrap failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
