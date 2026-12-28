import { describe, expect, it } from 'vitest';
import { readPrivateNetworks } from './private-networks.js';
import {
  inspectTailnetUrl,
  isAllowedTarget,
  isTailnetAddress,
  pinMagicDns,
  TailnetError,
} from './tailnet-host.js';

describe('tailnet hosts', () => {
  it('accepts the tailnet ranges and MagicDNS names', () => {
    expect(isTailnetAddress('100.64.0.1')).toBe(true);
    expect(isTailnetAddress('100.127.255.255')).toBe(true);
    expect(isTailnetAddress('fd7a:115c:a1e0::1')).toBe(true);
    expect(inspectTailnetUrl('http://100.64.1.5:8080/mcp')).toMatchObject({
      kind: 'literal',
      pin: { address: '100.64.1.5', family: 4, port: 8080, path: '/mcp' },
    });
    expect(inspectTailnetUrl('http://[fd7a:115c:a1e0::1]:8080/mcp')).toMatchObject({
      kind: 'literal',
      pin: { address: 'fd7a:115c:a1e0::1', family: 6, port: 8080, path: '/mcp' },
    });
    expect(inspectTailnetUrl('http://pi.tailnet.ts.net:8080/mcp')).toMatchObject({
      kind: 'name',
      host: 'pi.tailnet.ts.net',
      port: 8080,
    });
    const name = inspectTailnetUrl('https://pi.tailnet.ts.net/mcp');
    if (name.kind !== 'name') {
      throw new Error('expected a name');
    }
    expect(
      pinMagicDns(name, [{ address: '100.64.0.8' }, { address: 'fd7a:115c:a1e0::8' }]),
    ).toMatchObject({
      address: '100.64.0.8',
      hostname: 'pi.tailnet.ts.net',
      port: 443,
    });
  });

  it('rejects other networks, split DNS, and secrets in the URL', () => {
    for (const address of [
      '100.128.0.1',
      '100.63.255.255',
      '127.0.0.1',
      '10.0.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '8.8.8.8',
      '::1',
      '::ffff:100.64.0.1',
      'fd7a:115c:a1e1::1',
    ]) {
      expect(isTailnetAddress(address), address).toBe(false);
    }
    for (const url of [
      'http://127.0.0.1:8080/mcp',
      'http://evil.com/mcp',
      'http://pi.ts.net.evil.com/mcp',
      'http://ts.net/mcp',
      'http://user:pass@pi.tailnet.ts.net/mcp',
      'http://pi.tailnet.ts.net/mcp?token=secret',
      'file:///etc/passwd',
      'http://pi.tailnet.ts.net:0/mcp',
    ]) {
      expect(() => inspectTailnetUrl(url), url).toThrow(TailnetError);
    }
    const name = inspectTailnetUrl('http://pi.tailnet.ts.net/mcp');
    if (name.kind !== 'name') {
      throw new Error('expected a name');
    }
    expect(() => pinMagicDns(name, [{ address: '100.64.0.8' }, { address: '127.0.0.1' }])).toThrow(
      TailnetError,
    );
    expect(() => pinMagicDns(name, [])).toThrow(TailnetError);
    expect(() => pinMagicDns(name, [{ address: '8.8.8.8' }])).toThrow(TailnetError);
  });

  it('accepts a network the host listed, by address and by any name that resolves into it', () => {
    const home = readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24,fd00:1::/64' });
    expect(isAllowedTarget('192.168.1.50', home)).toBe(true);
    expect(isAllowedTarget('fd00:1::50', home)).toBe(true);
    expect(isAllowedTarget('100.64.0.8', home)).toBe(true);
    expect(isAllowedTarget('192.168.2.50', home)).toBe(false);
    expect(isAllowedTarget('192.168.1.50')).toBe(false);
    expect(inspectTailnetUrl('http://192.168.1.50:8080/mcp', home)).toMatchObject({
      kind: 'literal',
      pin: { address: '192.168.1.50', family: 4, port: 8080, path: '/mcp' },
    });
    expect(inspectTailnetUrl('http://[fd00:1::50]/mcp', home)).toMatchObject({
      kind: 'literal',
      pin: { address: 'fd00:1::50', family: 6, port: 80 },
    });
    for (const url of ['http://nas:8080/mcp', 'https://pi.home.arpa/mcp', 'http://nas.local/mcp']) {
      expect(inspectTailnetUrl(url, home), url).toMatchObject({ kind: 'name' });
    }
    const name = inspectTailnetUrl('https://pi.home.arpa/mcp', home);
    if (name.kind !== 'name') {
      throw new Error('expected a name');
    }
    expect(
      pinMagicDns(name, [{ address: '192.168.1.50' }, { address: '100.64.0.8' }], home),
    ).toMatchObject({ address: '192.168.1.50', hostname: 'pi.home.arpa', port: 443 });
    expect(() =>
      pinMagicDns(name, [{ address: '192.168.1.50' }, { address: '8.8.8.8' }], home),
    ).toThrow(TailnetError);
    expect(() => pinMagicDns(name, [{ address: '192.168.1.50' }])).toThrow(TailnetError);
  });

  it('keeps other names and networks out when the host listed one', () => {
    const home = readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24' });
    for (const url of [
      'http://192.168.2.50/mcp',
      'http://8.8.8.8/mcp',
      'http://[::ffff:192.168.1.50]/mcp',
      'http://bad_name/mcp',
      'http://user:pass@nas/mcp',
      'http://nas/mcp?token=secret',
    ]) {
      expect(() => inspectTailnetUrl(url, home), url).toThrow(TailnetError);
    }
    expect(() => inspectTailnetUrl('http://nas:8080/mcp')).toThrow(TailnetError);
    expect(() => inspectTailnetUrl('http://192.168.1.50/mcp')).toThrow(TailnetError);
  });

  it('never targets loopback or link-local, even when the host listed them', () => {
    const wide = readPrivateNetworks({
      FAUVE_PRIVATE_NETWORKS: '127.0.0.0/8,0.0.0.0/8,169.254.0.0/16,::1,fe80::/10',
    });
    for (const address of [
      '127.0.0.1',
      '127.9.9.9',
      '0.0.0.0',
      '169.254.169.254',
      '::1',
      'fe80::1',
    ]) {
      expect(isAllowedTarget(address, wide), address).toBe(false);
    }
    for (const url of [
      'http://127.0.0.1:4937/v1/pairing',
      'http://[::1]:4937/mcp',
      'http://0.0.0.0/mcp',
    ]) {
      expect(() => inspectTailnetUrl(url, wide), url).toThrow(TailnetError);
    }
    const name = inspectTailnetUrl('http://localhost:4937/mcp', wide);
    if (name.kind !== 'name') {
      throw new Error('expected a name');
    }
    expect(() => pinMagicDns(name, [{ address: '127.0.0.1' }], wide)).toThrow(TailnetError);
  });
});
