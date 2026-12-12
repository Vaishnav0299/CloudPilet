import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SECURE_ADDR, SECRETS_DIR, tlsRequest } from './tls-http.mjs';

async function main() {
  const initPath = resolve(SECRETS_DIR, 'init.json');
  const envKeys = process.env.OPENBAO_UNSEAL_KEYS
    ? process.env.OPENBAO_UNSEAL_KEYS.split(',').map((k) => k.trim()).filter(Boolean)
    : null;

  let keys = envKeys;
  if (!keys) {
    if (!existsSync(initPath)) {
      throw new Error(`No OPENBAO_UNSEAL_KEYS provided and ${initPath} not found.`);
    }
    const initMaterial = JSON.parse(readFileSync(initPath, 'utf8'));
    keys = initMaterial.keys_base64 ?? initMaterial.keys ?? [];
  }

  for (const key of keys) {
    const resp = await tlsRequest('/v1/sys/unseal', {
      method: 'PUT',
      body: JSON.stringify({ key }),
    });
    if (!resp.ok) {
      throw new Error(`Unseal step failed (HTTP ${resp.status})`);
    }
    const status = resp.json();
    if (status?.sealed === false) {
      for (let i = 0; i < 30; i++) {
        const postUnseal = await tlsRequest('/v1/sys/health');
        if (postUnseal.status === 200) {
          console.log(`Hardened OpenBao at ${SECURE_ADDR} unsealed and active.`);
          return;
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      console.log(`Hardened OpenBao at ${SECURE_ADDR} unsealed successfully.`);
      return;
    }
  }

  throw new Error('Provided unseal keys were insufficient to unseal OpenBao.');
}

main().catch((err) => {
  console.error('OpenBao unseal failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
