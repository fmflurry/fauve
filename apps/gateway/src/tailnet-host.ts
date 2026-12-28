import { BlockList, isIP } from 'node:net';
import { noPrivateNetworks, type PrivateNetworks } from './private-networks.js';

const cgnat = new BlockList();
cgnat.addSubnet('100.64.0.0', 10, 'ipv4');
const tailscaleIpv6 = new BlockList();
tailscaleIpv6.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6');

const magicDns =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/;
const hostName =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const neverTarget = new BlockList();
neverTarget.addSubnet('0.0.0.0', 8, 'ipv4');
neverTarget.addSubnet('127.0.0.0', 8, 'ipv4');
neverTarget.addSubnet('169.254.0.0', 16, 'ipv4');
neverTarget.addAddress('::', 'ipv6');
neverTarget.addAddress('::1', 'ipv6');
neverTarget.addSubnet('fe80::', 10, 'ipv6');

export class TailnetError extends Error {
  constructor() {
    super('Off the tailnet');
    this.name = 'TailnetError';
  }
}

export type TailnetPin = {
  readonly address: string;
  readonly family: 4 | 6;
  readonly hostname: string;
  readonly port: number;
  readonly protocol: 'http:' | 'https:';
  readonly path: string;
};

export type TailnetName = {
  readonly kind: 'name';
  readonly host: string;
  readonly port: number;
  readonly protocol: 'http:' | 'https:';
  readonly path: string;
};

function bareHost(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

export function isTailnetAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    return cgnat.check(address, 'ipv4');
  }
  if (kind === 6) {
    return tailscaleIpv6.check(address, 'ipv6');
  }
  return false;
}

export function isAllowedTarget(
  address: string,
  networks: PrivateNetworks = noPrivateNetworks,
): boolean {
  if (isTailnetAddress(address)) {
    return true;
  }
  const kind = isIP(address);
  if (kind === 0 || neverTarget.check(address, kind === 4 ? 'ipv4' : 'ipv6')) {
    return false;
  }
  return networks.has(address);
}

export function inspectTailnetUrl(
  raw: string,
  networks: PrivateNetworks = noPrivateNetworks,
): { kind: 'literal'; pin: TailnetPin } | TailnetName {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TailnetError();
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TailnetError();
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new TailnetError();
  }
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TailnetError();
  }
  const path = url.pathname.length === 0 ? '/' : url.pathname;
  const protocol = url.protocol as 'http:' | 'https:';
  const hostname = bareHost(url.hostname);
  const ipKind = isIP(hostname);
  if (ipKind === 4 || ipKind === 6) {
    if (!isAllowedTarget(hostname, networks)) {
      throw new TailnetError();
    }
    return {
      kind: 'literal',
      pin: { address: hostname, family: ipKind, hostname, port, protocol, path },
    };
  }
  const named = networks.entries.length > 0 ? hostName : magicDns;
  if (!named.test(hostname)) {
    throw new TailnetError();
  }
  return { kind: 'name', host: hostname, port, protocol, path };
}

export function pinMagicDns(
  name: TailnetName,
  addresses: readonly { address: string }[],
  networks: PrivateNetworks = noPrivateNetworks,
): TailnetPin {
  const first = addresses[0];
  if (first === undefined || addresses.some((item) => !isAllowedTarget(item.address, networks))) {
    throw new TailnetError();
  }
  const family = isIP(first.address);
  if (family !== 4 && family !== 6) {
    throw new TailnetError();
  }
  return {
    address: first.address,
    family,
    hostname: name.host,
    port: name.port,
    protocol: name.protocol,
    path: name.path,
  };
}
