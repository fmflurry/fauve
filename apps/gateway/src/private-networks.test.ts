import { describe, expect, it } from 'vitest';
import { noPrivateNetworks, readPrivateNetworks } from './private-networks.js';

describe('private networks', () => {
  it('lists nothing when the variable is unset or blank', () => {
    expect(readPrivateNetworks({}).entries).toEqual([]);
    expect(readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '  ' }).entries).toEqual([]);
    expect(readPrivateNetworks({}).has('192.168.1.5')).toBe(false);
    expect(noPrivateNetworks.has('192.168.1.5')).toBe(false);
  });

  it('reads networks and single addresses of both families', () => {
    const networks = readPrivateNetworks({
      FAUVE_PRIVATE_NETWORKS: ' 192.168.1.0/24, 10.8.0.2 ,fd00:1234::/32, fd99::7 ',
    });
    expect(networks.entries).toEqual([
      '192.168.1.0/24',
      '10.8.0.2/32',
      'fd00:1234::/32',
      'fd99::7/128',
    ]);
    for (const address of ['192.168.1.5', '192.168.1.255', '10.8.0.2', 'fd00:1234::9', 'fd99::7']) {
      expect(networks.has(address), address).toBe(true);
    }
    for (const address of [
      '192.168.2.5',
      '10.8.0.3',
      'fd00:1235::9',
      'fd99::8',
      '8.8.8.8',
      'not an address',
      '',
    ]) {
      expect(networks.has(address), address).toBe(false);
    }
  });

  it('never matches an IPv4 address written inside an IPv6 one', () => {
    const networks = readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24' });
    expect(networks.has('::ffff:192.168.1.5')).toBe(false);
    expect(networks.has('::ffff:c0a8:105')).toBe(false);
  });

  it('keeps a wide IPv6 entry from matching any IPv4 address', () => {
    const wide = readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '::/1' });
    expect(wide.has('8.8.8.8')).toBe(false);
    expect(wide.has('192.168.1.5')).toBe(false);
    expect(wide.has('::ffff:8.8.8.8')).toBe(false);
    expect(wide.has('2a01:db8::1')).toBe(true);
  });

  it('refuses an entry that is not a network, names every address, or is one too many', () => {
    for (const raw of [
      'home',
      '192.168.1.0/33',
      '192.168.1.0/',
      '192.168.1.0/2x',
      'fd00::/129',
      '0.0.0.0/0',
      '::/0',
      '192.168.1.0/24,,10.0.0.0/8',
    ]) {
      expect(() => readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: raw }), raw).toThrow(
        /FAUVE_PRIVATE_NETWORKS/,
      );
    }
    const many = Array.from({ length: 33 }, (_, index) => `10.0.${index}.0/24`).join(',');
    expect(() => readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: many })).toThrow(
      /FAUVE_PRIVATE_NETWORKS/,
    );
  });
});
