import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readListenConfig } from './config.js';

describe('listen config', () => {
  it('defaults to loopback, port 4937, and a data directory', () => {
    expect(readListenConfig({})).toEqual({
      host: '127.0.0.1',
      port: 4937,
      dbPath: path.join('data', 'fauve.sqlite'),
      corsOrigin: '*',
      rateLimitMax: 180,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      approvalTimeoutMs: 60_000,
      sandboxRoot: path.join('data', 'sandbox'),
      workspaceRoot: path.join('data', 'workspace'),
      sharedRoot: path.join('data', 'shared'),
      attachmentsRoot: path.join('data', 'attachments'),
      profilesRoot: path.join('data', 'profiles'),
      voiceRoot: path.join('data', 'voice'),
      browserDriver: 'playwright',
      browserWindow: 'minimized',
      hostComputer: true,
      mcpCommand: undefined,
      mcpArgs: [],
      mcpServerName: 'local',
      token: undefined,
      trustLoopback: true,
      webRoot: path.resolve(import.meta.dirname, '../../desktop/dist/desktop/browser'),
      hostnames: [],
    });
  });

  it('reads the names this gateway answers to behind a proxy', () => {
    expect(
      readListenConfig({ FAUVE_HOSTNAMES: ' Fauve.Home.Arpa , mini.lan,192.168.1.10 ' }).hostnames,
    ).toEqual(['fauve.home.arpa', 'mini.lan', '192.168.1.10']);
    for (const raw of ['https://mini.lan', 'mini.lan:4938', 'bad_name', 'a,,b', '-mini']) {
      expect(() => readListenConfig({ FAUVE_HOSTNAMES: raw }), raw).toThrow(
        'FAUVE_HOSTNAMES must be a comma-separated list of host names',
      );
    }
    const many = Array.from({ length: 9 }, (_, index) => `h${index}.lan`).join(',');
    expect(() => readListenConfig({ FAUVE_HOSTNAMES: many })).toThrow(
      'FAUVE_HOSTNAMES must be a comma-separated list of host names',
    );
  });

  it('serves the web app from FAUVE_WEB_ROOT when set', () => {
    expect(readListenConfig({ FAUVE_WEB_ROOT: ' /srv/fauve ' }).webRoot).toBe('/srv/fauve');
  });

  it('reads host, port, data dir, and browser origin from the environment', () => {
    expect(
      readListenConfig({
        FAUVE_HOST: '0.0.0.0',
        FAUVE_PORT: '4800',
        FAUVE_DATA_DIR: '/tmp/fauve-data',
        FAUVE_CORS_ORIGIN: 'http://localhost:4200',
        FAUVE_GATEWAY_TOKEN: '  fauve-shared-token  ',
        FAUVE_APPROVAL_TIMEOUT_MS: '7500',
        FAUVE_RATE_LIMIT_MAX: '1000',
      }),
    ).toMatchObject({
      host: '0.0.0.0',
      port: 4800,
      dbPath: path.join('/tmp/fauve-data', 'fauve.sqlite'),
      corsOrigin: 'http://localhost:4200',
      token: 'fauve-shared-token',
      approvalTimeoutMs: 7500,
      rateLimitMax: 1000,
      sandboxRoot: path.join('/tmp/fauve-data', 'sandbox'),
    });
  });

  it('opens the bot browser as a minimized window by default, and headless on request', () => {
    expect(readListenConfig({}).browserWindow).toBe('minimized');
    expect(readListenConfig({ FAUVE_BROWSER_WINDOW: 'headless' }).browserWindow).toBe('headless');
    expect(() => readListenConfig({ FAUVE_BROWSER_WINDOW: 'shown' })).toThrow(
      /FAUVE_BROWSER_WINDOW/,
    );
  });

  it('offers the server as a computer by default, and not with FAUVE_HOST_COMPUTER=off', () => {
    expect(readListenConfig({ FAUVE_HOST_COMPUTER: 'on' }).hostComputer).toBe(true);
    expect(readListenConfig({ FAUVE_HOST_COMPUTER: 'off' }).hostComputer).toBe(false);
    expect(() => readListenConfig({ FAUVE_HOST_COMPUTER: 'maybe' })).toThrow(/FAUVE_HOST_COMPUTER/);
  });

  it('rejects a bad browser driver and MCP argument list', () => {
    expect(() => readListenConfig({ FAUVE_BROWSER_DRIVER: 'webkit' })).toThrow(
      /FAUVE_BROWSER_DRIVER/,
    );
    expect(() => readListenConfig({ FAUVE_TRUST_LOOPBACK: 'maybe' })).toThrow(
      /FAUVE_TRUST_LOOPBACK/,
    );
    expect(readListenConfig({ FAUVE_TRUST_LOOPBACK: 'false' }).trustLoopback).toBe(false);
    expect(() => readListenConfig({ FAUVE_MCP_ARGS: '{' })).toThrow(/FAUVE_MCP_ARGS/);
    expect(() => readListenConfig({ FAUVE_MCP_ARGS: '[1]' })).toThrow(/FAUVE_MCP_ARGS/);
    expect(
      readListenConfig({
        FAUVE_BROWSER_DRIVER: 'fake',
        FAUVE_MCP_COMMAND: 'node',
        FAUVE_MCP_ARGS: '["fixtures/mcp-echo.mjs"]',
        FAUVE_MCP_SERVER_NAME: 'echo',
      }),
    ).toMatchObject({
      browserDriver: 'fake',
      mcpCommand: 'node',
      mcpArgs: ['fixtures/mcp-echo.mjs'],
      mcpServerName: 'echo',
    });
  });

  it('rejects a port that is not a TCP port', () => {
    expect(() => readListenConfig({ FAUVE_PORT: 'nope' })).toThrow(/FAUVE_PORT/);
    expect(() => readListenConfig({ FAUVE_PORT: '0' })).toThrow(/FAUVE_PORT/);
    expect(() => readListenConfig({ FAUVE_PORT: '65536' })).toThrow(/FAUVE_PORT/);
    expect(() => readListenConfig({ FAUVE_APPROVAL_TIMEOUT_MS: '0' })).toThrow(
      /FAUVE_APPROVAL_TIMEOUT_MS/,
    );
    expect(() => readListenConfig({ FAUVE_APPROVAL_TIMEOUT_MS: '1000' })).toThrow(
      /FAUVE_APPROVAL_TIMEOUT_MS must be from 5000/,
    );
    expect(() => readListenConfig({ FAUVE_APPROVAL_TIMEOUT_MS: 'nope' })).toThrow(
      /FAUVE_APPROVAL_TIMEOUT_MS/,
    );
    expect(() => readListenConfig({ FAUVE_RATE_LIMIT_MAX: '0' })).toThrow(/FAUVE_RATE_LIMIT_MAX/);
  });
});
