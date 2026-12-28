import { describe, expect, it } from 'vitest';
import { inferDesktopMode } from './desktop-mode.rule';

describe('inferDesktopMode', () => {
  it('treats loopback as host and any other address as client', () => {
    expect(inferDesktopMode('http://127.0.0.1:4937')).toBe('host');
    expect(inferDesktopMode('http://localhost:4937/')).toBe('host');
    expect(inferDesktopMode('http://[::1]:4937')).toBe('host');
    expect(inferDesktopMode('https://mini.tailnet.ts.net')).toBe('client');
    expect(inferDesktopMode('not a url')).toBe('client');
  });
});
