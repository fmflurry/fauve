import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::', 96],
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
  ['64:ff9b:1::', 48],
  ['::ffff:0:0:0', 96],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

export type Resolve = (hostname: string) => Promise<readonly string[]>;

export const resolveAll: Resolve = async (hostname) =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

export type Interfaces = Readonly<Record<string, readonly NetworkInterfaceInfo[] | undefined>>;

function isOwnAddress(address: string, family: 'ipv4' | 'ipv6', interfaces: Interfaces): boolean {
  const own = new BlockList();
  for (const entry of Object.values(interfaces).flat()) {
    if (entry === undefined || entry.internal) {
      continue;
    }
    if (entry.family === 'IPv6') {
      own.addSubnet(entry.address, 64, 'ipv6');
    } else if (entry.family === 'IPv4') {
      own.addAddress(entry.address, 'ipv4');
    }
  }
  return own.check(address, family);
}

export function isPrivateAddress(
  address: string,
  interfaces: () => Interfaces = networkInterfaces,
): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const target = mapped ?? address;
  const kind = isIP(target);
  if (kind === 0) {
    return false;
  }
  const family = kind === 4 ? 'ipv4' : 'ipv6';
  if (blocked.check(target, family)) {
    return true;
  }
  try {
    return isOwnAddress(target, family, interfaces());
  } catch {
    return true;
  }
}

export async function isPrivateHost(hostname: string, resolve = resolveAll): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }
  if (isIP(host) !== 0 || host.startsWith('::ffff:')) {
    return isPrivateAddress(host);
  }
  try {
    return (await resolve(host)).some((address) => isPrivateAddress(address));
  } catch {
    return false;
  }
}
