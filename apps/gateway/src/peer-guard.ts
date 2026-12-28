import { BlockList, isIP, type Server } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { PrivateNetworks } from './private-networks.js';
import type { Interfaces } from './private-target.js';

export type PeerPolicy = 'private' | 'any';

export function readPeerPolicy(env: NodeJS.ProcessEnv): PeerPolicy {
  const raw = (env.FAUVE_PEERS ?? 'private').trim();
  if (raw === '' || raw === 'private') {
    return 'private';
  }
  if (raw === 'any') {
    return 'any';
  }
  throw new Error('FAUVE_PEERS must be private or any');
}

const privateRanges = new BlockList();
for (const [network, prefix] of [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['100.64.0.0', 10],
  ['169.254.0.0', 16],
] as const) {
  privateRanges.addSubnet(network, prefix, 'ipv4');
}
privateRanges.addAddress('::1', 'ipv6');
privateRanges.addSubnet('fc00::', 7, 'ipv6');
privateRanges.addSubnet('fe80::', 10, 'ipv6');

function isOwnNetwork(address: string, family: 'ipv4' | 'ipv6', interfaces: Interfaces): boolean {
  const own = new BlockList();
  for (const entry of Object.values(interfaces).flat()) {
    if (entry === undefined || entry.internal) {
      continue;
    }
    if (entry.family === 'IPv4') {
      own.addAddress(entry.address, 'ipv4');
      continue;
    }
    const prefix = Number(entry.cidr?.split('/')[1] ?? Number.NaN);
    const known = Number.isInteger(prefix) && prefix >= 0 && prefix <= 128;
    own.addSubnet(entry.address, known ? Math.max(prefix, 64) : 128, 'ipv6');
  }
  return own.check(address, family);
}

export function isPrivatePeer(
  address: string | undefined,
  networks: PrivateNetworks,
  interfaces: () => Interfaces = networkInterfaces,
): boolean {
  const bare = (address ?? '').split('%')[0] ?? '';
  const target = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare)?.[1] ?? bare;
  const kind = isIP(target);
  if (kind === 0) {
    return false;
  }
  const family = kind === 4 ? 'ipv4' : 'ipv6';
  if (privateRanges.check(target, family) || networks.has(target)) {
    return true;
  }
  try {
    return isOwnNetwork(target, family, interfaces());
  } catch {
    return false;
  }
}

const loggedPeersMax = 50;

export function guardPeers(
  server: Server,
  allowed: (address: string | undefined) => boolean,
  log?: (line: string) => void,
): void {
  const logged = new Set<string>();
  let stopped = false;
  server.on('connection', (socket) => {
    const peer = socket.remoteAddress;
    if (allowed(peer)) {
      return;
    }
    socket.destroy();
    const name = peer ?? 'an unnamed peer';
    if (log === undefined || stopped || logged.has(name)) {
      return;
    }
    if (logged.size >= loggedPeersMax) {
      stopped = true;
      log('more peers were refused; further ones are not logged');
      return;
    }
    logged.add(name);
    log(
      `refused ${name}: not on a private network. FAUVE_PRIVATE_NETWORKS adds a network, FAUVE_PEERS=any accepts every peer.`,
    );
  });
}
