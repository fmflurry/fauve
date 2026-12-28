import { describe, expect, it } from 'vitest';
import { defaultGatewayUrl, gatewayOriginPattern, normalizeGatewayUrl } from './gateway-url';
import { redeemPairingCode, type FetchLike } from './pairing';

const device = {
  id: '6f1c2a3b-4d5e-4f60-8a7b-8c9d0e1f2a3b',
  name: 'Chrome',
  platform: 'darwin',
  role: 'phone',
  createdAt: '2026-11-27T10:00:00.000Z',
  revokedAt: null,
  lastSeenAt: null,
};
const token = 'a'.repeat(64);

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { calls, fetchFn };
}

describe('normalizeGatewayUrl', () => {
  it('drops trailing slashes and keeps a path', () => {
    expect(normalizeGatewayUrl('http://127.0.0.1:4937///')).toBe('http://127.0.0.1:4937');
    expect(normalizeGatewayUrl(' https://mini.tail.ts.net/fauve/ ')).toBe(
      'https://mini.tail.ts.net/fauve',
    );
  });

  it('adds http:// to a bare host and uses the default when empty', () => {
    expect(normalizeGatewayUrl('192.168.1.20:4937')).toBe('http://192.168.1.20:4937');
    expect(normalizeGatewayUrl('')).toBe(defaultGatewayUrl);
  });

  it('refuses other schemes, credentials, and queries', () => {
    expect(() => normalizeGatewayUrl('ftp://mini')).toThrow();
    expect(() => normalizeGatewayUrl('javascript:alert(1)')).toThrow();
    expect(() => normalizeGatewayUrl('http://me:pw@mini')).toThrow();
    expect(() => normalizeGatewayUrl('http://mini/?x=1')).toThrow();
  });

  it('asks for the host without its port', () => {
    expect(gatewayOriginPattern('http://127.0.0.1:4937')).toBe('http://127.0.0.1/*');
    expect(gatewayOriginPattern('https://mini.tail.ts.net/fauve')).toBe(
      'https://mini.tail.ts.net/*',
    );
  });
});

describe('redeemPairingCode', () => {
  it('posts the code and keeps the token, device, and base URL', async () => {
    const { calls, fetchFn } = fakeFetch(201, { device, token });
    const session = await redeemPairingCode(fetchFn, 'http://127.0.0.1:4937/', ' abcd-2345 ');
    expect(session).toEqual({ baseUrl: 'http://127.0.0.1:4937', token, device });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://127.0.0.1:4937/v1/pairing/redeem');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ code: 'ABCD2345' });
    expect(new Headers(calls[0]?.init?.headers).has('Authorization')).toBe(false);
  });

  it('refuses a code the gateway refused', async () => {
    const { fetchFn } = fakeFetch(400, {
      error: { code: 'pairing_rejected', message: 'Pairing code not accepted' },
    });
    await expect(redeemPairingCode(fetchFn, defaultGatewayUrl, 'ABCD2345')).rejects.toThrow(
      'The pairing code was not accepted',
    );
  });

  it('refuses a malformed code without calling the gateway', async () => {
    const { calls, fetchFn } = fakeFetch(201, { device, token });
    await expect(redeemPairingCode(fetchFn, defaultGatewayUrl, 'ab1')).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('says when the gateway cannot be reached', async () => {
    const fetchFn: FetchLike = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(redeemPairingCode(fetchFn, defaultGatewayUrl, 'ABCD2345')).rejects.toThrow(
      'The gateway could not be reached',
    );
  });
});
