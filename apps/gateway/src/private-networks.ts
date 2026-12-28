import { BlockList, isIP } from 'node:net';

export type PrivateNetworks = {
  readonly entries: readonly string[];
  has(address: string): boolean;
};

const maxEntries = 32;
const invalid =
  'FAUVE_PRIVATE_NETWORKS must list at most 32 networks like 192.168.1.0/24 or fd00::/8';

const carriedIpv4 = new BlockList();
carriedIpv4.addSubnet('::ffff:0:0', 96, 'ipv6');

export const noPrivateNetworks: PrivateNetworks = { entries: [], has: () => false };

function parseEntry(raw: string): { address: string; prefix: number; family: 'ipv4' | 'ipv6' } {
  const [address = '', prefixText, ...rest] = raw.split('/');
  const kind = isIP(address);
  if (kind === 0 || rest.length > 0) {
    throw new Error(invalid);
  }
  const widest = kind === 4 ? 32 : 128;
  if (prefixText === undefined) {
    return { address, prefix: widest, family: kind === 4 ? 'ipv4' : 'ipv6' };
  }
  if (!/^[0-9]{1,3}$/.test(prefixText)) {
    throw new Error(invalid);
  }
  const prefix = Number(prefixText);
  if (prefix < 1 || prefix > widest) {
    throw new Error(invalid);
  }
  return { address, prefix, family: kind === 4 ? 'ipv4' : 'ipv6' };
}

export function readPrivateNetworks(env: NodeJS.ProcessEnv): PrivateNetworks {
  const raw = (env.FAUVE_PRIVATE_NETWORKS ?? '').trim();
  if (raw.length === 0) {
    return noPrivateNetworks;
  }
  const parsed = raw.split(',').map((item) => parseEntry(item.trim()));
  if (parsed.length > maxEntries) {
    throw new Error(invalid);
  }
  const ipv4 = new BlockList();
  const ipv6 = new BlockList();
  for (const entry of parsed) {
    (entry.family === 'ipv4' ? ipv4 : ipv6).addSubnet(entry.address, entry.prefix, entry.family);
  }
  return {
    entries: parsed.map((entry) => `${entry.address}/${entry.prefix}`),
    has(address) {
      const kind = isIP(address);
      if (kind === 4) {
        return ipv4.check(address, 'ipv4');
      }
      if (kind === 6) {
        return !carriedIpv4.check(address, 'ipv6') && ipv6.check(address, 'ipv6');
      }
      return false;
    },
  };
}
