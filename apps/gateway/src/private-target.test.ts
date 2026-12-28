import { describe, expect, it } from 'vitest';
import { createBrowserDriver, createMemoryBrowserLauncher } from './browser-driver.js';
import { isPrivateAddress, isPrivateHost } from './private-target.js';
import { tmpdir } from 'node:os';
import path from 'node:path';

const resolveTo =
  (...addresses: string[]) =>
  async (): Promise<readonly string[]> =>
    addresses;

describe('private targets for a bot browser', () => {
  it('blocks loopback, private, link-local, tailnet, and localhost names', async () => {
    for (const host of [
      '127.0.0.1',
      '127.8.9.1',
      '[::1]',
      '::ffff:127.0.0.1',
      '[::ffff:7f00:1]',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.101.102.103',
      '0.0.0.0',
      'fe80::1',
      '[::7f00:1]',
      '64:ff9b::7f00:1',
      '2002:7f00:1::',
      '198.18.0.1',
      '224.0.0.1',
      'fd12::1',
      'localhost',
      'gateway.localhost',
    ]) {
      expect(await isPrivateHost(host, resolveTo('93.184.215.14')), host).toBe(true);
    }
  });

  it('blocks site-local, multicast, local NAT64, and translated IPv6 forms', () => {
    for (const address of ['fec0::1', 'ff02::1', '64:ff9b:1::7f00:1', '::ffff:0:7f00:1']) {
      expect(isPrivateAddress(address)).toBe(true);
    }
    expect(isPrivateAddress('2606:4700::1111')).toBe(false);
  });

  it("blocks this host's own global IPv6 addresses and the /64 its LAN shares", () => {
    const interfaces = {
      en0: [
        {
          address: '2a01:cb00:1234:5600:aaaa:bbbb:cccc:dddd',
          netmask: 'ffff:ffff:ffff:ffff::',
          family: 'IPv6',
          mac: '00:00:00:00:00:00',
          internal: false,
          cidr: '2a01:cb00:1234:5600:aaaa:bbbb:cccc:dddd/64',
          scopeid: 0,
        },
        {
          address: '203.0.113.7',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: '00:00:00:00:00:00',
          internal: false,
          cidr: '203.0.113.7/24',
        },
      ],
    } as const;
    let reads = 0;
    const own = () => {
      reads += 1;
      return interfaces;
    };
    expect(isPrivateAddress('2a01:cb00:1234:5600:aaaa:bbbb:cccc:dddd', own)).toBe(true);
    expect(isPrivateAddress('2a01:cb00:1234:5600::42', own)).toBe(true);
    expect(isPrivateAddress('2a01:cb00:1234:5601::42', own)).toBe(false);
    expect(isPrivateAddress('2a01:cb00:1234:5600::42', () => ({}))).toBe(false);
    expect(isPrivateAddress('203.0.113.7', own)).toBe(true);
    expect(isPrivateAddress('203.0.113.8', own)).toBe(false);
    expect(reads).toBe(5);
    expect(isPrivateAddress('10.0.0.1', own)).toBe(true);
    expect(isPrivateAddress('fe80::1', own)).toBe(true);
    expect(isPrivateAddress('example.com', own)).toBe(false);
    expect(reads).toBe(5);
    const unreadable = () => {
      throw new Error('EPERM');
    };
    expect(isPrivateAddress('203.0.113.8', unreadable)).toBe(true);
  });

  it('blocks a public name that resolves to a private address, and lets a public one through', async () => {
    expect(await isPrivateHost('rebind.example', resolveTo('8.8.8.8', '127.0.0.1'))).toBe(true);
    expect(await isPrivateHost('example.com', resolveTo('93.184.215.14'))).toBe(false);
    expect(await isPrivateHost('8.8.8.8')).toBe(false);
    const unresolved = async (): Promise<readonly string[]> => {
      throw new Error('ENOTFOUND');
    };
    expect(await isPrivateHost('nowhere.invalid', unresolved)).toBe(false);
  });

  it("refuses to open the gateway's own address in a bot's browser", async () => {
    const driver = createBrowserDriver(
      path.join(tmpdir(), 'fauve-private-target'),
      createMemoryBrowserLauncher(),
    );
    const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
    await expect(driver.navigate(botId, 'http://127.0.0.1:4937/v1/settings')).rejects.toThrow(
      'Local and private network addresses are blocked',
    );
    await expect(driver.navigate(botId, 'http://localhost:4937/')).rejects.toThrow(
      'Local and private network addresses are blocked',
    );
    expect(driver.status(botId).phase).toBe('closed');
  });
});
