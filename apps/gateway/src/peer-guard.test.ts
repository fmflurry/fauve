import { createServer, request, type Server } from 'node:http';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { guardPeers, isPrivatePeer, readPeerPolicy } from './peer-guard.js';
import { noPrivateNetworks, readPrivateNetworks } from './private-networks.js';

const none = (): Record<string, NetworkInterfaceInfo[]> => ({});

const home = (): Record<string, NetworkInterfaceInfo[]> => ({
  en0: [
    {
      address: '203.0.113.7',
      netmask: '255.255.255.0',
      family: 'IPv4',
      mac: '00:00:00:00:00:01',
      internal: false,
      cidr: '203.0.113.7/24',
    },
    {
      address: '2a01:db8:1:2::10',
      netmask: 'ffff:ffff:ffff:ffff::',
      family: 'IPv6',
      mac: '00:00:00:00:00:01',
      internal: false,
      cidr: '2a01:db8:1:2::10/64',
      scopeid: 0,
    },
  ],
});

describe('peer policy', () => {
  it('is private unless the owner says any', () => {
    expect(readPeerPolicy({})).toBe('private');
    expect(readPeerPolicy({ FAUVE_PEERS: ' private ' })).toBe('private');
    expect(readPeerPolicy({ FAUVE_PEERS: 'any' })).toBe('any');
    expect(() => readPeerPolicy({ FAUVE_PEERS: 'public' })).toThrow(
      'FAUVE_PEERS must be private or any',
    );
  });
});

describe('private peers', () => {
  it('accepts loopback, the private ranges, the tailnet, and link-local', () => {
    for (const address of [
      '127.0.0.1',
      '::1',
      '::ffff:127.0.0.1',
      '10.1.2.3',
      '172.16.0.9',
      '172.31.255.255',
      '192.168.1.20',
      '::ffff:192.168.1.20',
      '100.64.0.8',
      '169.254.10.1',
      'fd7a:115c:a1e0::8',
      'fd12:3456::1',
      'fe80::1',
      'fe80::1%en0',
    ]) {
      expect(isPrivatePeer(address, noPrivateNetworks, none), address).toBe(true);
    }
  });

  it('refuses a public peer, a carried IPv4 address, and an address it cannot read', () => {
    for (const address of [
      '8.8.8.8',
      '::ffff:8.8.8.8',
      '172.32.0.1',
      '100.128.0.1',
      '2a01:db8::1',
      '2002:c0a8:101::1',
      '64:ff9b::c0a8:101',
      'home',
      '',
      undefined,
    ]) {
      expect(isPrivatePeer(address, noPrivateNetworks, none), String(address)).toBe(false);
    }
  });

  it('accepts this host own address and the IPv6 network it shares with its LAN', () => {
    expect(isPrivatePeer('203.0.113.7', noPrivateNetworks, home)).toBe(true);
    expect(isPrivatePeer('203.0.113.8', noPrivateNetworks, home)).toBe(false);
    expect(isPrivatePeer('2a01:db8:1:2::99', noPrivateNetworks, home)).toBe(true);
    expect(isPrivatePeer('2a01:db8:1:3::99', noPrivateNetworks, home)).toBe(false);
  });

  it('accepts only the one address of an interface that holds no network', () => {
    const vpn = (): Record<string, NetworkInterfaceInfo[]> => ({
      utun4: [
        {
          address: '2a01:db8:1:2::10',
          netmask: 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
          family: 'IPv6',
          mac: '00:00:00:00:00:00',
          internal: false,
          cidr: '2a01:db8:1:2::10/128',
          scopeid: 0,
        },
        {
          address: '2a01:db8:9::10',
          netmask: 'ffff:ffff:ffff::',
          family: 'IPv6',
          mac: '00:00:00:00:00:00',
          internal: false,
          cidr: '2a01:db8:9::10/48',
          scopeid: 0,
        },
      ],
    });
    expect(isPrivatePeer('2a01:db8:1:2::10', noPrivateNetworks, vpn)).toBe(true);
    expect(isPrivatePeer('2a01:db8:1:2:dead::1', noPrivateNetworks, vpn)).toBe(false);
    expect(isPrivatePeer('2a01:db8:9::99', noPrivateNetworks, vpn)).toBe(true);
    expect(isPrivatePeer('2a01:db8:9:1::99', noPrivateNetworks, vpn)).toBe(false);
  });

  it('accepts only the address itself when the interface gives no readable prefix', () => {
    const unread = (): Record<string, NetworkInterfaceInfo[]> => ({
      en0: [
        {
          address: '2a01:db8:1:2::10',
          netmask: 'ffff:ffff:ffff:ffff::',
          family: 'IPv6',
          mac: '00:00:00:00:00:01',
          internal: false,
          cidr: null,
          scopeid: 0,
        },
      ],
    });
    expect(isPrivatePeer('2a01:db8:1:2::10', noPrivateNetworks, unread)).toBe(true);
    expect(isPrivatePeer('2a01:db8:1:2:dead::1', noPrivateNetworks, unread)).toBe(false);
  });

  it('keeps a public IPv4 peer out when the owner listed a wide IPv6 network', () => {
    const wide = readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '::/1' });
    expect(isPrivatePeer('8.8.8.8', wide, none)).toBe(false);
    expect(isPrivatePeer('::ffff:8.8.8.8', wide, none)).toBe(false);
  });

  it('accepts a network the owner listed', () => {
    const networks = readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '203.0.113.0/24' });
    expect(isPrivatePeer('203.0.113.8', networks, none)).toBe(true);
    expect(isPrivatePeer('::ffff:203.0.113.8', networks, none)).toBe(true);
    expect(isPrivatePeer('203.0.114.8', networks, none)).toBe(false);
  });

  it('refuses a public peer when the host addresses cannot be read', () => {
    const broken = (): Record<string, NetworkInterfaceInfo[]> => {
      throw new Error('no interfaces');
    };
    expect(isPrivatePeer('8.8.8.8', noPrivateNetworks, broken)).toBe(false);
    expect(isPrivatePeer('192.168.1.20', noPrivateNetworks, broken)).toBe(true);
  });
});

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

function close(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

function get(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('guarded listener', () => {
  it('answers an allowed peer', async () => {
    const server = createServer((_req, res) => res.end('hello'));
    const seen: (string | undefined)[] = [];
    guardPeers(server, (address) => {
      seen.push(address);
      return true;
    });
    const port = await listen(server);
    await expect(get(port)).resolves.toBe('hello');
    expect(seen).toEqual(['127.0.0.1']);
    await close(server);
  });

  it('closes a refused peer before any request is read, and logs each address once', async () => {
    let requests = 0;
    const server = createServer((_req, res) => {
      requests += 1;
      res.end('hello');
    });
    const lines: string[] = [];
    guardPeers(
      server,
      () => false,
      (line) => lines.push(line),
    );
    const port = await listen(server);
    await expect(get(port)).rejects.toThrow();
    await expect(get(port)).rejects.toThrow();
    expect(requests).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('127.0.0.1');
    await close(server);
  });

  it('logs the first 50 refused addresses, says it stops, and still refuses the rest', () => {
    const server = createTcpServer();
    const lines: string[] = [];
    guardPeers(
      server,
      () => false,
      (line) => lines.push(line),
    );
    let destroyed = 0;
    const connect = (remoteAddress: string | undefined): void => {
      server.emit('connection', {
        remoteAddress,
        destroy: () => {
          destroyed += 1;
        },
      });
    };
    for (let index = 0; index < 60; index += 1) {
      connect(`203.0.113.${index}`);
    }
    connect(undefined);
    expect(destroyed).toBe(61);
    expect(lines).toHaveLength(51);
    expect(lines[49]).toContain('203.0.113.49');
    expect(lines[50]).toBe('more peers were refused; further ones are not logged');
  });

  it('names a peer with no address', () => {
    const server = createTcpServer();
    const lines: string[] = [];
    guardPeers(
      server,
      () => false,
      (line) => lines.push(line),
    );
    server.emit('connection', { remoteAddress: undefined, destroy: () => undefined });
    expect(lines[0]).toContain('refused an unnamed peer');
  });
});
