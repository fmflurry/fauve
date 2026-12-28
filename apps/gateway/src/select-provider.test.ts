import { describe, expect, it } from 'vitest';
import { homedir } from 'node:os';
import path from 'node:path';
import { acpRoot, defaultAgentBase, insideHome, selectModelProvider } from './select-provider.js';

describe('selectModelProvider', () => {
  it('defaults to echo without the Claude Code CLI on PATH', () => {
    const noFolder = (): string => {
      throw new Error('only the claude provider needs a folder');
    };
    expect(selectModelProvider({}, fetch, noFolder).id).toBe('echo');
    expect(selectModelProvider({ PATH: '' }, fetch, noFolder).id).toBe('echo');
    expect(selectModelProvider({ FAUVE_PROVIDER: 'echo' }, fetch).id).toBe('echo');
  });

  it('defaults to Claude Code when its CLI is on PATH, unless echo is set', () => {
    const dir = path.dirname(process.execPath);
    const command = path.basename(process.execPath);
    const env = { PATH: dir, FAUVE_CLAUDE_COMMAND: command };
    expect(selectModelProvider(env, fetch).id).toBe('claude-code');
    expect(selectModelProvider({ ...env, FAUVE_PROVIDER: ' ' }, fetch).id).toBe('claude-code');
    expect(selectModelProvider({ ...env, FAUVE_PROVIDER: 'echo' }, fetch).id).toBe('echo');
  });

  it('runs Claude Code with sonnet by default and checks the effort', () => {
    const claude = selectModelProvider({ FAUVE_PROVIDER: 'claude' }, fetch);
    expect(claude.id).toBe('claude-code');
    expect(claude.label).toBe('Claude · sonnet');
    expect(
      selectModelProvider(
        { FAUVE_PROVIDER: 'claude', FAUVE_CLAUDE_MODEL: 'opus', FAUVE_CLAUDE_EFFORT: 'high' },
        fetch,
      ).label,
    ).toBe('Claude · opus · high');
    expect(() =>
      selectModelProvider({ FAUVE_PROVIDER: 'claude', FAUVE_CLAUDE_EFFORT: 'huge' }, fetch),
    ).toThrow(/FAUVE_CLAUDE_EFFORT/);
  });

  it('runs an ACP agent named by FAUVE_ACP_COMMAND with JSON array args', () => {
    const acp = selectModelProvider(
      {
        FAUVE_PROVIDER: 'acp',
        FAUVE_ACP_COMMAND: 'my-agent',
        FAUVE_ACP_ARGS: '["--experimental-acp"]',
      },
      fetch,
    );
    expect(acp.id).toBe('acp');
    expect(acp.label).toBe('ACP (my-agent)');
    expect(() => selectModelProvider({ FAUVE_PROVIDER: 'acp' }, fetch)).toThrow(
      /FAUVE_ACP_COMMAND/,
    );
    for (const bad of ['--flag', '"x"', '[1]']) {
      expect(() =>
        selectModelProvider(
          { FAUVE_PROVIDER: 'acp', FAUVE_ACP_COMMAND: 'my-agent', FAUVE_ACP_ARGS: bad },
          fetch,
        ),
      ).toThrow(/FAUVE_ACP_ARGS/);
    }
  });

  it('expands a leading ~/ in FAUVE_ACP_ROOT', () => {
    expect(acpRoot({ FAUVE_ACP_ROOT: '~/agents' })).toBe(path.join(homedir(), 'agents'));
    expect(acpRoot({ FAUVE_ACP_ROOT: '/srv/acp' })).toBe('/srv/acp');
  });

  it('puts the default ACP root outside the home folder', () => {
    expect(acpRoot({}, () => '/base')).toBe('/base/acp');
    expect(acpRoot({ FAUVE_ACP_ROOT: '  ' }, () => '/base')).toBe('/base/acp');
    expect(insideHome(acpRoot({}))).toBe(false);
    expect(defaultAgentBase('darwin', () => '/private/var/folders/ab/xyz/0')).toBe(
      '/private/var/folders/ab/xyz/0/fauve',
    );
    expect(defaultAgentBase('linux', () => null, 501)).toBe('/var/tmp/fauve-501');
    expect(
      insideHome(
        defaultAgentBase('darwin', () => null),
        '/Users/dev-user',
      ),
    ).toBe(false);
  });

  it('tells a folder inside the home folder', () => {
    expect(insideHome('/Users/sample/.fauve/acp', '/Users/sample')).toBe(true);
    expect(insideHome('/Users/sample', '/Users/sample')).toBe(true);
    expect(insideHome('/Users/sample2/acp', '/Users/sample')).toBe(false);
    expect(insideHome('/var/tmp/fauve-501/acp', '/Users/sample')).toBe(false);
  });

  it('requires a base URL and an API key for the OpenAI-compatible provider', () => {
    expect(() => selectModelProvider({ FAUVE_PROVIDER: 'openai' }, fetch)).toThrow(
      /OPENAI_BASE_URL/,
    );
    expect(() =>
      selectModelProvider(
        { FAUVE_PROVIDER: 'openai', OPENAI_BASE_URL: 'https://example.test/v1' },
        fetch,
      ),
    ).toThrow(/OPENAI_API_KEY/);
  });

  it('uses gpt-4o-mini when OPENAI_MODEL is unset', async () => {
    let model = '';
    const fetchImpl: typeof fetch = async (_url, init) => {
      const parsed: unknown = JSON.parse(String(init?.body));
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'model' in parsed &&
        typeof parsed.model === 'string'
      ) {
        model = parsed.model;
      }
      return new Response('data: [DONE]\n\n', { status: 200 });
    };
    const provider = selectModelProvider(
      {
        FAUVE_PROVIDER: 'openai',
        OPENAI_BASE_URL: 'https://example.test/v1',
        OPENAI_API_KEY: 'sk-test',
      },
      fetchImpl,
    );
    expect(provider.id).toBe('openai-compatible');
    const deltas: string[] = [];
    for await (const delta of provider.complete({
      botName: 'Nimbus',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      deltas.push(delta);
    }
    expect(deltas).toEqual([]);
    expect(model).toBe('gpt-4o-mini');
  });

  it('selects Ollama on localhost with no API key', async () => {
    let sawAuthorization = false;
    const fetchImpl: typeof fetch = async (_url, init) => {
      sawAuthorization = new Headers(init?.headers).has('authorization');
      return new Response(`${JSON.stringify({ message: { content: 'ok' }, done: true })}\n`, {
        status: 200,
      });
    };
    const provider = selectModelProvider({ FAUVE_PROVIDER: 'ollama' }, fetchImpl);
    expect(provider.id).toBe('ollama');
    const deltas: string[] = [];
    for await (const delta of provider.complete({
      botName: 'Nimbus',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      deltas.push(delta);
    }
    expect(deltas).toEqual(['ok']);
    expect(sawAuthorization).toBe(false);
    expect(() =>
      selectModelProvider({ FAUVE_PROVIDER: 'ollama', FAUVE_OLLAMA_URL: 'file:///tmp/x' }, fetch),
    ).toThrow(/FAUVE_OLLAMA_URL/);
  });

  it('rejects an unknown provider name', () => {
    expect(() => selectModelProvider({ FAUVE_PROVIDER: 'nope' }, fetch)).toThrow(/FAUVE_PROVIDER/);
  });
});
