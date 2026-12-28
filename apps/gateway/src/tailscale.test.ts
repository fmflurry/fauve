import { describe, expect, it } from 'vitest';
import { tailscaleCommand, tailscaleStatus } from './tailscale.js';

describe('tailscale status', () => {
  it('stays off and never reads an auth key', () => {
    const status = tailscaleStatus({ TS_AUTHKEY: 'tskey-secret' });
    expect(status).toEqual({
      mode: 'off',
      hostname: null,
      url: null,
      command: tailscaleCommand,
    });
    expect(JSON.stringify(status)).not.toContain('tskey');
  });

  it('reports the mock hostname without starting a process', () => {
    expect(tailscaleStatus({ FAUVE_TAILSCALE: 'mock', TS_AUTHKEY: 'tskey-secret' })).toEqual({
      mode: 'mock',
      hostname: 'fauve.tailnet.ts.net',
      url: 'https://fauve.tailnet.ts.net',
      command: 'tailscale serve --bg 4937',
    });
  });

  it('shows the manual serve command when the hostname is missing', () => {
    expect(tailscaleStatus({ FAUVE_TAILSCALE: 'serve' })).toEqual({
      mode: 'serve',
      hostname: null,
      url: null,
      command: 'tailscale serve --bg 4937',
    });
    expect(
      tailscaleStatus({ FAUVE_TAILSCALE: 'serve', FAUVE_TAILSCALE_HOSTNAME: 'mini.ts.net' }),
    ).toEqual({
      mode: 'serve',
      hostname: 'mini.ts.net',
      url: 'https://mini.ts.net',
      command: 'tailscale serve --bg 4937',
    });
  });

  it('rejects an unknown mode', () => {
    expect(() => tailscaleStatus({ FAUVE_TAILSCALE: 'login' })).toThrow(
      'FAUVE_TAILSCALE must be off, mock, or serve',
    );
  });
});
