import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BACKUPS_DIR, SECURE_ADDR, SECRETS_DIR, ensureDir, tlsRequest } from './tls-http.mjs';

function resolveOperatorToken() {
  if (process.env.OPENBAO_BACKUP_TOKEN?.trim()) {
    return process.env.OPENBAO_BACKUP_TOKEN.trim();
  }
  const initPath = resolve(SECRETS_DIR, 'init.json');
  if (existsSync(initPath)) {
    const initMaterial = JSON.parse(readFileSync(initPath, 'utf8'));
    if (initMaterial.root_token) return initMaterial.root_token;
  }
  throw new Error('Provide OPENBAO_BACKUP_TOKEN or offline init.json for snapshot backup/restore.');
}

async function main() {
  ensureDir(BACKUPS_DIR);
  const token = resolveOperatorToken();
  const restoreArgIndex = process.argv.indexOf('--restore');

  if (restoreArgIndex !== -1) {
    const snapPath = process.argv[restoreArgIndex + 1];
    if (!snapPath || !existsSync(snapPath)) {
      throw new Error('Specify a valid snapshot file after --restore.');
    }
    const data = readFileSync(snapPath);
    const resp = await tlsRequest('/v1/sys/storage/raft/snapshot', {
      method: 'POST',
      token,
      headers: { 'Content-Type': 'application/octet-stream' },
      body: data,
      timeoutMs: 20000,
    });
    if (!resp.ok) {
      throw new Error(`Raft snapshot restore failed (HTTP ${resp.status})`);
    }
    console.log(`Restored OpenBao Raft snapshot from ${snapPath} to ${SECURE_ADDR}.`);
    return;
  }

  const resp = await tlsRequest('/v1/sys/storage/raft/snapshot', {
    method: 'GET',
    token,
    timeoutMs: 20000,
  });
  if (!resp.ok) {
    throw new Error(`Raft snapshot creation failed (HTTP ${resp.status})`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = resolve(BACKUPS_DIR, `openbao-raft-${stamp}.snap`);
  writeFileSync(outPath, resp.buffer, { mode: 0o600 });
  console.log(`Saved encrypted OpenBao Raft snapshot (${resp.buffer.length} bytes) to ${outPath}.`);
}

main().catch((err) => {
  console.error('OpenBao backup/restore error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
