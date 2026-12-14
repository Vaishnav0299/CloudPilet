import { describe, it, expect, vi } from 'vitest';
import { approvedOrigins, uptimeInput } from '@cloudpilot/shared';
import { checkEndpoint, publicAddress } from './uptime.js';
const origin = 'https://status.example.com';
const config = JSON.stringify({ one: [origin, 'http://status.example.com'] });
const spec = { origin, timeout: 1000, expected: 200 };
const address = '93.184.216.34';
const dns = async () => [{ family: 4, address }];
describe('approved uptime destinations', () => {
  it('restricts schemes, hosts, credentials, paths, ports and workspace', async () => {
    for (const url of [
      'file:///etc',
      'https://127.0.0.1',
      'https://[::1]',
      'https://0x7f000001',
      'http://metadata.google.internal',
      'http://localhost',
      origin + ':8443',
      origin + '?a=b',
      origin + '/login',
      'https://a:b@example.com',
      origin + '#x',
    ]) {
      expect(approvedOrigins('one', JSON.stringify({ one: [url] }))).toEqual([]);
    }
    expect(approvedOrigins('two', config)).toEqual([]);
    expect(approvedOrigins('one', 'invalid')).toEqual([]);
    const lookup = vi.fn(dns);
    await expect(checkEndpoint('two', spec, config, lookup, async () => 200)).rejects.toThrow('denied');
    expect(lookup).not.toHaveBeenCalled();
    expect(uptimeInput.safeParse({ ...spec, expected: 302 }).success).toBe(false);
  });
  it('blocks non-public addresses and mixed DNS responses before transport', async () => {
    const send = vi.fn(async () => 200);
    for (const ip of [
      '127.0.0.1',
      '0.0.0.0',
      '10.0.0.1',
      '172.31.2.1',
      '192.168.1.1',
      '100.100.100.200',
      '169.254.169.254',
      '168.63.129.16',
      '198.18.0.1',
      '224.0.0.1',
      '::ffff:127.0.0.1',
      '::1',
    ]) {
      expect(publicAddress(ip)).toBe(false);
      await expect(
        checkEndpoint('one', spec, config, async () => [...(await dns()), { family: 4, address: ip }], send),
      ).rejects.toThrow('denied');
    }
    expect(send).not.toHaveBeenCalled();
  });
  it('pins the validated address, refuses redirects and rechecks DNS on each probe', async () => {
    const resolve = vi
      .fn(dns)
      .mockResolvedValueOnce(await dns())
      .mockResolvedValueOnce([{ family: 4, address: '169.254.169.254' }]);
    const send = vi.fn(async (url: URL, ip: string) => {
      expect(url.hostname).toBe('status.example.com');
      expect(ip).toBe(address);
      return 302;
    });
    await expect(checkEndpoint('one', spec, config, resolve, send)).resolves.toMatchObject({
      code: 302,
      available: false,
    });
    await expect(checkEndpoint('one', spec, config, resolve, send)).rejects.toThrow('denied');
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('records expected status and leaves latency unknown on timeout', async () => {
    await expect(
      checkEndpoint('one', { ...spec, origin: 'http://status.example.com' }, config, dns, async () => 200),
    ).resolves.toMatchObject({ available: true, code: 200 });
    await expect(
      checkEndpoint('one', { ...spec, timeout: 5 }, config, dns, () => new Promise(() => {})),
    ).resolves.toEqual({ available: false, latency: null, code: null });
  });
});
