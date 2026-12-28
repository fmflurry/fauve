import { timingSafeEqual } from 'node:crypto';

const denied = {
  ok: false as const,
  message: 'A gateway token is required off loopback',
};

const proxyHeaderNames = new Set([
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'forwarded',
  'x-real-ip',
]);

export function hasProxyHeaders(
  headers: Record<string, string | string[] | undefined> | undefined,
): boolean {
  if (headers === undefined) {
    return false;
  }
  return Object.keys(headers).some((name) => {
    const lower = name.toLowerCase();
    return proxyHeaderNames.has(lower) || lower.startsWith('tailscale-');
  });
}

export function isLoopbackAddress(address: string | undefined): boolean {
  if (address === undefined || address.length === 0) {
    return false;
  }
  const normalized = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
  return normalized === '127.0.0.1' || normalized === '::1';
}

export function authorizePeer(input: {
  remoteAddress: string | undefined;
  authorization: string | undefined;
  token: string | undefined;
  headers?: Record<string, string | string[] | undefined>;
  trustLoopback?: boolean;
}): { ok: true } | { ok: false; message: string } {
  const trustLoopback = input.trustLoopback !== false;
  if (trustLoopback && isLoopbackAddress(input.remoteAddress) && !hasProxyHeaders(input.headers)) {
    return { ok: true };
  }
  const token = input.token?.trim() ?? '';
  const header = input.authorization ?? '';
  const prefix = 'Bearer ';
  if (token.length === 0 || !header.startsWith(prefix)) {
    return denied;
  }
  const given = header.slice(prefix.length);
  if (given.length === 0 || given.trim() !== given) {
    return denied;
  }
  const presented = Buffer.from(given);
  const expected = Buffer.from(token);
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return denied;
  }
  return { ok: true };
}
