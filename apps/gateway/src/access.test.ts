import { describe, expect, it } from 'vitest';
import { authorizePeer, hasProxyHeaders } from './access.js';

const token = 'fauve-shared-token';

describe('peer access', () => {
  it('allows loopback without a token and requires the shared token everywhere else', () => {
    expect(authorizePeer({ remoteAddress: '127.0.0.1', authorization: undefined, token })).toEqual({
      ok: true,
    });
    expect(
      authorizePeer({ remoteAddress: '::1', authorization: undefined, token: undefined }),
    ).toEqual({ ok: true });
    expect(
      authorizePeer({ remoteAddress: '::ffff:127.0.0.1', authorization: 'Bearer wrong', token }),
    ).toEqual({ ok: true });
    expect(
      authorizePeer({ remoteAddress: '100.64.0.2', authorization: undefined, token: undefined }),
    ).toEqual({ ok: false, message: 'A gateway token is required off loopback' });
    expect(
      authorizePeer({ remoteAddress: '100.64.0.2', authorization: 'Bearer nope', token }),
    ).toEqual({
      ok: false,
      message: 'A gateway token is required off loopback',
    });
    expect(
      authorizePeer({ remoteAddress: '100.64.0.2', authorization: `Bearer ${token}`, token }),
    ).toEqual({ ok: true });
    expect(
      authorizePeer({ remoteAddress: '100.64.0.2', authorization: `Bearer ${token} `, token }),
    ).toEqual({ ok: false, message: 'A gateway token is required off loopback' });
  });

  it('does not trust loopback when a proxy or Tailscale header is present', () => {
    const headers = [
      { 'x-forwarded-for': '100.64.0.2' },
      { 'x-forwarded-host': 'fauve.tailnet.ts.net' },
      { 'x-forwarded-proto': 'https' },
      { forwarded: 'for=100.64.0.2' },
      { 'x-real-ip': '100.64.0.2' },
      { 'tailscale-user-login': 'camille@github' },
      { 'Tailscale-User-Name': 'Camille' },
    ];
    for (const header of headers) {
      expect(hasProxyHeaders(header)).toBe(true);
      expect(
        authorizePeer({
          remoteAddress: '127.0.0.1',
          authorization: undefined,
          token,
          headers: header,
        }),
      ).toEqual({ ok: false, message: 'A gateway token is required off loopback' });
      expect(
        authorizePeer({
          remoteAddress: '127.0.0.1',
          authorization: `Bearer ${token}`,
          token,
          headers: header,
        }),
      ).toEqual({ ok: true });
    }
    expect(hasProxyHeaders({ host: '127.0.0.1' })).toBe(false);
  });

  it('requires a token on loopback when loopback trust is off', () => {
    expect(
      authorizePeer({
        remoteAddress: '127.0.0.1',
        authorization: undefined,
        token,
        trustLoopback: false,
      }),
    ).toEqual({ ok: false, message: 'A gateway token is required off loopback' });
    expect(
      authorizePeer({
        remoteAddress: '::1',
        authorization: `Bearer ${token}`,
        token,
        trustLoopback: false,
      }),
    ).toEqual({ ok: true });
  });
});
