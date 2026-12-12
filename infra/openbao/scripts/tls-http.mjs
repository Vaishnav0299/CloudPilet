import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import * as https from 'node:https';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '../../..');
export const OPENBAO_DIR = resolve(here, '..');
export const CERTS_DIR = resolve(OPENBAO_DIR, 'certs');
export const POLICIES_DIR = resolve(OPENBAO_DIR, 'policies');
export const SECRETS_DIR = resolve(OPENBAO_DIR, 'secrets');
export const BACKUPS_DIR = resolve(SECRETS_DIR, 'backups');

export const SECURE_PORT = Number(process.env.OPENBAO_SECURE_PORT ?? '8202');
export const SECURE_ADDR = `https://127.0.0.1:${SECURE_PORT}`;

export function findOpenSsl() {
  const candidates =
    process.platform === 'win32'
      ? ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe']
      : ['openssl'];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // continue checking next binary candidate
    }
  }
  throw new Error('OpenSSL binary not found in PATH or standard Git for Windows installation.');
}

export function ensureDir(dir) {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

export function tlsRequest(path, options = {}) {
  const caCertPath = resolve(CERTS_DIR, 'ca.crt');
  const ca = readFileSync(caCertPath);
  const url = new URL(path, SECURE_ADDR);
  const method = options.method ?? 'GET';
  const bodyBuffer = options.body
    ? Buffer.isBuffer(options.body)
      ? options.body
      : Buffer.from(options.body)
    : undefined;
  const headers = {
    'Content-Type': 'application/json',
    ...(bodyBuffer ? { 'Content-Length': String(bodyBuffer.byteLength) } : {}),
    ...(options.token ? { 'X-Vault-Token': options.token } : {}),
    ...(options.headers ?? {}),
  };

  return new Promise((resolvePromise, reject) => {
    const req = https.request(
      url,
      {
        method,
        headers,
        ca,
        rejectUnauthorized: true,
        timeout: options.timeoutMs ?? 30000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const status = res.statusCode ?? 500;
          resolvePromise({
            status,
            ok: status >= 200 && status < 300,
            buffer,
            text: () => buffer.toString('utf8'),
            json: () => {
              const raw = buffer.toString('utf8');
              return raw ? JSON.parse(raw) : null;
            },
          });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`OpenBao TLS request timed out on ${path}`)));
    req.on('error', reject);
    if (bodyBuffer) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}

export function parseEnvFile(filePath) {
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  const result = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    result[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return result;
}
