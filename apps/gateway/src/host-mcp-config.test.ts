import { describe, expect, it } from 'vitest';
import { configuredServers, readEnvServers, validateSettingsSave } from './host-mcp-config.js';
import { readPrivateNetworks } from './private-networks.js';

const pi = {
  name: 'pi',
  transport: 'http' as const,
  url: 'http://pi.tailnet.ts.net:8080/mcp',
  tokenEnv: 'FAUVE_MCP_TOKEN_PI',
};

describe('host mcp config', () => {
  it('keeps the single stdio server from the old environment variables', () => {
    expect(
      readEnvServers({
        FAUVE_MCP_COMMAND: 'node',
        FAUVE_MCP_ARGS: '["fixtures/mcp-echo.mjs"]',
        FAUVE_MCP_SERVER_NAME: 'echo',
      }),
    ).toMatchObject({
      legacy: 'echo',
      servers: [
        {
          name: 'echo',
          transport: 'stdio',
          command: 'node',
          args: ['fixtures/mcp-echo.mjs'],
          legacy: true,
          source: 'env',
        },
      ],
    });
  });

  it('reads a tailnet server and refuses one off the tailnet or a stored token', () => {
    expect(
      readEnvServers({
        FAUVE_MCP_SERVERS: JSON.stringify([pi]),
      }).servers,
    ).toMatchObject([{ name: 'pi', source: 'env', legacy: false, tokenEnv: 'FAUVE_MCP_TOKEN_PI' }]);
    expect(() =>
      readEnvServers({
        FAUVE_MCP_SERVERS: JSON.stringify([{ ...pi, url: 'http://127.0.0.1/mcp' }]),
      }),
    ).toThrow(/tailnet/);
    expect(() =>
      readEnvServers({
        FAUVE_MCP_SERVERS: JSON.stringify([{ ...pi, token: 'fauve-mcp-test-token' }]),
      }),
    ).toThrow(/must not contain a token/);
    expect(() => readEnvServers({ FAUVE_MCP_COMMAND: 'node', FAUVE_MCP_ARGS: '{' })).toThrow(
      /FAUVE_MCP_ARGS/,
    );
    const ten = Array.from({ length: 10 }, (_, index) => ({
      name: `s${index}`,
      transport: 'stdio',
      command: 'node',
    }));
    expect(() =>
      readEnvServers({
        FAUVE_MCP_SERVERS: JSON.stringify(ten),
        FAUVE_MCP_COMMAND: 'node',
        FAUVE_MCP_SERVER_NAME: 'legacy',
      }),
    ).toThrow(/Too many MCP servers/);
  });

  it('saves an HTTP server and refuses a token value', () => {
    const env = readEnvServers({}).servers;
    expect(validateSettingsSave({ servers: [pi] }, env)).toEqual({
      ok: true,
      servers: [{ ...pi }],
    });
    const rejected = validateSettingsSave(
      { servers: [{ ...pi, tokenEnv: 'fauve-mcp-test-token' }] },
      env,
    );
    expect(rejected).toEqual({
      ok: false,
      message: 'A token is named FAUVE_MCP_TOKEN_* on the gateway',
    });
    expect(JSON.stringify(rejected)).not.toContain('fauve-mcp-test-token');
    const hidden = validateSettingsSave(
      { servers: [{ ...pi, token: 'fauve-mcp-test-token' }] },
      env,
    );
    expect(hidden.ok).toBe(false);
    expect(JSON.stringify(hidden)).not.toContain('fauve-mcp-test-token');
    expect(
      validateSettingsSave({ servers: [{ ...pi, url: 'http://10.1.1.1/mcp' }] }, env),
    ).toMatchObject({
      ok: false,
    });
  });

  it('takes a server on a network the host listed, from the environment, Settings, and the store', () => {
    const nas = { name: 'nas', transport: 'http' as const, url: 'http://192.168.1.50:8080/mcp' };
    const named = { name: 'box', transport: 'http' as const, url: 'https://box.home.arpa/mcp' };
    const home = { FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24' };
    expect(
      readEnvServers({ ...home, FAUVE_MCP_SERVERS: JSON.stringify([nas, named]) }).servers,
    ).toMatchObject([{ name: 'nas' }, { name: 'box' }]);
    expect(() => readEnvServers({ FAUVE_MCP_SERVERS: JSON.stringify([nas]) })).toThrow(
      'FAUVE_MCP_SERVERS has a server outside the tailnet and FAUVE_PRIVATE_NETWORKS',
    );
    expect(() => readEnvServers({ FAUVE_PRIVATE_NETWORKS: 'home' })).toThrow(
      /FAUVE_PRIVATE_NETWORKS/,
    );
    const networks = readPrivateNetworks(home);
    expect(validateSettingsSave({ servers: [nas, named] }, [], networks)).toMatchObject({
      ok: true,
      servers: [{ name: 'nas' }, { name: 'box' }],
    });
    expect(validateSettingsSave({ servers: [nas] }, [])).toEqual({
      ok: false,
      message: 'An HTTP MCP server must be on the tailnet or a network in FAUVE_PRIVATE_NETWORKS',
    });
    expect(
      validateSettingsSave(
        { servers: [{ ...nas, url: 'http://127.0.0.1:4937/mcp' }] },
        [],
        networks,
      ),
    ).toMatchObject({ ok: false });
    const clear = { ...nas, tokenEnv: 'FAUVE_MCP_TOKEN_PI' };
    expect(validateSettingsSave({ servers: [clear] }, [], networks)).toEqual({
      ok: false,
      message: 'A server off the tailnet takes a token only over https',
    });
    expect(
      validateSettingsSave(
        { servers: [{ ...clear, url: 'https://192.168.1.50/mcp' }] },
        [],
        networks,
      ),
    ).toMatchObject({ ok: true });
    expect(() => readEnvServers({ ...home, FAUVE_MCP_SERVERS: JSON.stringify([clear]) })).toThrow(
      'FAUVE_MCP_SERVERS has a server off the tailnet that takes a token over http',
    );
    expect(configuredServers(home, [nas]).servers).toMatchObject([
      { name: 'nas', source: 'settings' },
    ]);
    expect(configuredServers({}, [nas]).servers).toEqual([]);
  });
});
