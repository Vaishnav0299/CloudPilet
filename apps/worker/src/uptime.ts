import { lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { approvedOrigins, fixtureOrigin } from '@cloudpilot/shared';

export function publicAddress(ip: string) {
  if (!isIPv4(ip)) return false;
  const [a, b, c] = ip.split('.').map(Number) as [number, number, number, number];
  return (
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113) &&
    ip !== '168.63.129.16'
  );
}
type Transport = (url: URL, address: string, signal: AbortSignal) => Promise<number>;
const pinned: Transport = (url, address, signal) =>
  new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? https : http;
    const req = request(
      url,
      {
        method: 'HEAD',
        agent: false,
        signal,
        family: 4,
        maxHeaderSize: 8192,
        lookup: (_name, _opts, done) => done(null, address, 4),
        headers: { 'User-Agent': 'CloudPilot-Uptime/1', Connection: 'close' },
      },
      (res) => {
        const code = res.statusCode;
        const peer = res.socket.remoteAddress;
        res.destroy();
        if (!code || peer !== address) reject(Error('Unexpected peer'));
        else resolve(code);
      },
    );
    req.on('error', () => reject(Error('Check failed')));
    req.end();
  });

export interface Endpoint {
  origin: string;
  timeout: number;
  expected: number;
}
export interface UptimeResult {
  available: boolean;
  latency: number | null;
  code: number | null;
}
export async function checkEndpoint(
  workspaceId: string,
  spec: Endpoint,
  config: string | undefined,
  resolveHost = (host: string) => lookup(host, { all: true, verbatim: true }),
  send: Transport = pinned,
): Promise<UptimeResult> {
  if (
    !Number.isFinite(spec.timeout) ||
    spec.timeout <= 0 ||
    !approvedOrigins(workspaceId, config).includes(spec.origin)
  )
    throw Error('Destination denied');
  const url = new URL(spec.origin);
  const controller = new AbortController();
  const begin = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = async () => {
      const records = await resolveHost(url.hostname);
      if (!records.length || !records.every((r) => r.family === 4 && publicAddress(r.address)))
        throw Error('Destination denied');
      controller.signal.throwIfAborted();
      const code = await send(url, records[0]!.address, controller.signal);
      // Redirects are terminal failures, even when they point back to an approved origin.
      return {
        code,
        available: code === spec.expected && (code < 300 || code >= 400),
        latency: Math.max(1, Math.round(performance.now() - begin)),
      };
    };
    return await Promise.race([
      request(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => {
            controller.abort();
            reject(Error('Timed out'));
          },
          Math.min(10000, spec.timeout),
        );
      }),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message === 'Destination denied') throw error;
    return { available: false, code: null, latency: null };
  } finally {
    clearTimeout(timer);
  }
}
export function probe(workspaceId: string, spec: Endpoint) {
  if (process.env.TEST_MONITORING === 'true' && process.env.CLOUDPILOT_E2E_ID) {
    if (spec.origin !== fixtureOrigin) throw Error('Unknown fixture');
    return Promise.resolve({ code: 200, latency: 12, available: spec.expected === 200 });
  }
  return checkEndpoint(workspaceId, spec, process.env.MONITORING_UPTIME_ORIGINS);
}
