import { describe, expect, it } from 'vitest';
import { serverSettings, type GatewayHttpOptions } from './server.js';

function options(
  autonomousOn?: boolean,
  stored: { autonomous?: boolean } = {},
): GatewayHttpOptions {
  return {
    store: { readSettings: () => stored },
    autonomousOn,
  } as unknown as GatewayHttpOptions;
}

describe('serverSettings autonomous default', () => {
  it('approves by default when nothing is stored and no option is given', () => {
    expect(serverSettings(options()).autonomous).toBe(true);
  });

  it('keeps the entry point able to turn the default off', () => {
    expect(serverSettings(options(false)).autonomous).toBe(false);
    expect(serverSettings(options(true)).autonomous).toBe(true);
  });

  it('lets the owner’s stored choice win over the default and the option', () => {
    expect(serverSettings(options(undefined, { autonomous: false })).autonomous).toBe(false);
    expect(serverSettings(options(false, { autonomous: true })).autonomous).toBe(true);
  });
});

describe('serverSettings golem browser backend (ADR 0242)', () => {
  const stored = (browserBackend?: 'auto' | 'extension' | 'playwright' | null) =>
    ({
      store: { readSettings: () => (browserBackend === undefined ? {} : { browserBackend }) },
    }) as unknown as GatewayHttpOptions;

  it('is auto until the owner picks one, and null goes back to auto', () => {
    expect(serverSettings(stored()).browserBackend).toBe('auto');
    expect(serverSettings(stored(null)).browserBackend).toBe('auto');
    expect(serverSettings(stored('extension')).browserBackend).toBe('extension');
    expect(serverSettings(stored('playwright')).browserBackend).toBe('playwright');
  });
});
