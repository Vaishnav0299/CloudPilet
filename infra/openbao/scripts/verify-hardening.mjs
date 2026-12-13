import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OpenBaoSecretStore, buildSecretRef, managementRef } from '../../../packages/secrets/dist/index.js';
import { REPO_ROOT, SECURE_ADDR, SECRETS_DIR, parseEnvFile, tlsRequest } from './tls-http.mjs';

async function main() {
  const apiEnv = parseEnvFile(resolve(SECRETS_DIR, 'api.env'));
  const workerEnv = parseEnvFile(resolve(SECRETS_DIR, 'worker.env'));
  const initMaterial = JSON.parse(readFileSync(resolve(SECRETS_DIR, 'init.json'), 'utf8'));

  const apiStore = new OpenBaoSecretStore({
    address: apiEnv.OPENBAO_ADDR,
    expectedPolicy: 'cloudpilot-api',
    roleId: apiEnv.OPENBAO_ROLE_ID,
    secretId: apiEnv.OPENBAO_SECRET_ID,
    caCertPath: apiEnv.OPENBAO_CACERT,
    securityMode: 'hardened',
  });

  const workerStore = new OpenBaoSecretStore({
    address: workerEnv.OPENBAO_ADDR,
    expectedPolicy: 'cloudpilot-worker',
    roleId: workerEnv.OPENBAO_ROLE_ID,
    secretId: workerEnv.OPENBAO_SECRET_ID,
    caCertPath: workerEnv.OPENBAO_CACERT,
    securityMode: 'hardened',
  });

  // 1. Verify runtime AppRole posture (TLS + initialized + unsealed + non-root)
  await workerStore.assertRuntimePolicy();
  const apiPosture = await apiStore.getRealProviderReadiness();
  assert.equal(apiPosture.ready, true, `API store readiness failed: ${apiPosture.reason}`);
  assert.equal(apiPosture.tlsEnabled, true);
  assert.equal(apiPosture.rootTokenProhibitedOk, true);

  // 2. Verify root token is rejected by hardened runtime guardrails
  const forbiddenRootStore = new OpenBaoSecretStore({
    address: apiEnv.OPENBAO_ADDR,
    token: initMaterial.root_token,
    caCertPath: apiEnv.OPENBAO_CACERT,
    securityMode: 'hardened',
  });
  await assert.rejects(() => forbiddenRootStore.assertRuntimePolicy(), /root token/i);

  // 3. Write secret with API AppRole, verify Worker AppRole can read it
  const ref = buildSecretRef({
    workspaceId: 'ws_hardening_test',
    accountId: randomUUID(),
  });
  await apiStore.putSecret(ref, { apiToken: 'verify-secret-persistence-123' });
  const workerLoaded = await workerStore.getSecret(ref);
  assert.equal(workerLoaded.apiToken, 'verify-secret-persistence-123');

  const ops = parseEnvFile(resolve(SECRETS_DIR, 'operations.env'));
  const operations = new OpenBaoSecretStore({
    address: ops.OPENBAO_ADDR, expectedPolicy: 'cloudpilot-operations', securityMode: 'hardened',
    roleId: ops.OPENBAO_ROLE_ID, secretId: ops.OPENBAO_SECRET_ID, caCertPath: ops.OPENBAO_CACERT,
  });
  await operations.assertRuntimePolicy();
  const management = managementRef('ws_hardening_test', randomUUID());
  const denied = (err) => err?.statusCode === 403;
  await apiStore.putSecret(management, { sentinel: 'operations' });
  assert.equal((await operations.getSecret(management)).sentinel, 'operations');
  await assert.rejects(apiStore.getSecret(management), denied);
  await assert.rejects(workerStore.getSecret(management), denied);
  await assert.rejects(operations.getSecret(ref), denied);
  await assert.rejects(operations.putSecret(management, {}), denied);
  await assert.rejects(operations.deleteSecret(management), denied);
  await apiStore.deleteSecret(management);
  await assert.rejects(operations.getSecret(management), (err) => err?.statusCode === 404);
  console.log('Operations policy separation and credential purge passed');

  // 4. Verify unauthorized secret operations fail cleanly with 403
  await assert.rejects(
    () => workerStore.putSecret(ref, { apiToken: 'unauthorized-write' }),
    (err) => err?.code === 'SECRET_PERMISSION_DENIED' && err?.statusCode === 403,
  );
  await assert.rejects(
    () => workerStore.deleteSecret(ref),
    (err) => err?.code === 'SECRET_PERMISSION_DENIED' && err?.statusCode === 403,
  );

  // Verify unauthenticated / arbitrary wrong token gets denied
  const badStore = new OpenBaoSecretStore({
    address: apiEnv.OPENBAO_ADDR,
    token: 'hvs.invalid-unauthorized-token',
    caCertPath: apiEnv.OPENBAO_CACERT,
    securityMode: 'hardened',
  });
  await assert.rejects(() => badStore.getSecret(ref), (err) => err?.statusCode === 403);

  // 5. Restart persistent container -> confirm sealed -> unseal -> verify secret survives
  const restart = spawnSync(
    'docker',
    ['compose', '-p', 'cloudpilot-secure', '-f', 'docker-compose.secure.yml', 'restart', 'openbao-secure'],
    {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    },
  );
  assert.equal(restart.status, 0, 'Failed to restart cloudpilot-openbao-secure container');

  let sealedDetected = false;
  for (let i = 0; i < 30; i++) {
    try {
      const health = await tlsRequest('/v1/sys/health');
      if (health.status === 503 && health.json()?.sealed === true) {
        sealedDetected = true;
        break;
      }
    } catch {
      // Container TLS listener restarting
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.equal(sealedDetected, true, 'Expected restarted OpenBao to enter sealed state before manual unseal');

  execFileSync(process.execPath, ['infra/openbao/scripts/unseal.mjs'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  // 6. Confirm previously written secret persists after restart + unseal, then clean up
  const afterRestart = await apiStore.getSecret(ref);
  assert.equal(afterRestart.apiToken, 'verify-secret-persistence-123');
  await apiStore.putSecret(ref, { apiToken: 'replacement-test-value' });
  assert.equal((await workerStore.getSecret(ref)).apiToken, 'replacement-test-value');
  await apiStore.deleteSecret(ref);
  await assert.rejects(workerStore.getSecret(ref), (err) => err?.statusCode === 404);

  console.log(
    `Hardened OpenBao verification PASSED at ${SECURE_ADDR}: AppRole TLS auth ok, root token rejected, unauthorized worker write/delete denied (403), secret persisted across restart & unseal.`,
  );
}

main().catch((err) => {
  console.error('Hardened OpenBao verification FAILED:', err);
  process.exit(1);
});
