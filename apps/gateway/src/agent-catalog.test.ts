import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { claudeBashOutputMaxChars, claudeMaxMcpOutputTokens } from './tool-output.js';
import { agentCatalog, golemClaudeSettings, knownAgents, resolveOnPath } from './agent-catalog.js';
import { AcpModelProvider, insideGitWorkTree } from './acp-provider.js';
import { entryArgs } from './cli-flags.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-catalog-'));
const bin = path.join(scratch, 'bin');
const other = path.join(scratch, 'other');
mkdirSync(bin);
mkdirSync(other);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function fake(dir: string, name: string, mode = 0o755): void {
  const file = path.join(dir, name);
  writeFileSync(file, '#!/bin/sh\n');
  chmodSync(file, mode);
}

fake(other, 'claude-agent-acp');
fake(bin, 'not-exec', 0o644);
mkdirSync(path.join(bin, 'a-dir'));

describe('agent catalog', () => {
  it('finds an executable file on PATH and nothing else', () => {
    const pathEnv = [bin, other].join(path.delimiter);
    const claude = path.join(other, 'claude-agent-acp');
    expect(resolveOnPath('claude-agent-acp', pathEnv)).toBe(claude);
    expect(resolveOnPath('not-exec', pathEnv)).toBeNull();
    expect(resolveOnPath('a-dir', pathEnv)).toBeNull();
    expect(resolveOnPath('missing', pathEnv)).toBeNull();
    expect(resolveOnPath('claude-agent-acp', '')).toBeNull();
    expect(resolveOnPath('claude-agent-acp', ['.', 'other', bin].join(path.delimiter))).toBeNull();
    expect(resolveOnPath('../other/claude-agent-acp', other)).toBeNull();
    expect(resolveOnPath(claude, '')).toBe(claude);
  });

  it('lists packaged agents with installed flags and no command', () => {
    const pathEnv = [bin, other].join(path.delimiter);
    const claude = {
      id: 'claude',
      label: 'Claude Code',
      installed: true,
      installHint: 'npm install -g @agentclientprotocol/claude-agent-acp',
      installable: true,
      installMethod: 'npm',
    };
    expect(agentCatalog({ PATH: pathEnv }, scratch).has('opencode')).toBe(true);
    expect(agentCatalog({ PATH: pathEnv }, scratch).has('codex')).toBe(true);
    const installed = agentCatalog({ PATH: pathEnv }, scratch).list();
    expect(installed).toEqual([
      claude,
      {
        id: 'opencode',
        label: 'OpenCode',
        installed: false,
        installHint: 'npm install -g @opencode/cli',
        installable: true,
        installMethod: 'npm',
      },
      {
        id: 'codex',
        label: 'Codex',
        installed: false,
        installHint: 'npm install -g @agentclientprotocol/codex-acp',
        installable: true,
        installMethod: 'npm',
      },
      {
        id: 'antigravity',
        label: 'Antigravity',
        installed: false,
        installHint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
        installable: true,
        installMethod: 'script',
      },
      {
        id: 'vibe',
        label: 'Mistral Vibe',
        installed: false,
        installHint: 'uv tool install --python 3.14 mistral-vibe',
        installable: true,
        installMethod: 'uv-tool',
      },
      {
        id: 'grok',
        label: 'Grok',
        installed: false,
        installHint: 'npm install -g @xai-official/grok',
        installable: true,
        installMethod: 'npm',
      },
    ]);
    expect(agentCatalog({ PATH: bin }, scratch).list()[0]?.installed).toBe(false);
  });

  it('adds FAUVE_ACP_COMMAND as a custom entry', () => {
    const catalog = agentCatalog(
      { PATH: bin, FAUVE_ACP_COMMAND: process.execPath, FAUVE_ACP_ARGS: '["agent.mjs"]' },
      scratch,
    );
    expect(catalog.list().at(-1)).toEqual({
      id: 'custom',
      label: `Custom (${path.basename(process.execPath)})`,
      installed: true,
      installHint: null,
      installable: false,
    });
    const resolved = catalog.resolve('custom');
    expect(resolved.kind).toBe('ready');
    expect(resolved.kind === 'ready' && resolved.provider).toBeInstanceOf(AcpModelProvider);
  });

  it('resolves an installed agent, a missing one, and an unknown id', () => {
    const ready = agentCatalog({ PATH: other }, scratch).resolve('claude');
    expect(ready.kind === 'ready' && ready.provider.label).toBe('Claude Code');
    const catalog = agentCatalog({ PATH: bin }, scratch);
    expect(catalog.resolve('claude')).toEqual({ kind: 'missing', label: 'Claude Code' });
    expect(catalog.resolve('codex')).toEqual({ kind: 'missing', label: 'Codex' });
    expect(catalog.resolve('custom')).toEqual({ kind: 'unknown' });
    expect(catalog.resolve('antigravity')).toEqual({ kind: 'missing', label: 'Antigravity' });
    expect(catalog.resolve('gemini')).toEqual({ kind: 'unknown' });
    expect(catalog.resolve('gemini-api')).toEqual({ kind: 'unknown' });
    expect(catalog.resolve('vibe')).toEqual({ kind: 'missing', label: 'Mistral Vibe' });
    expect(catalog.resolve('grok')).toEqual({ kind: 'missing', label: 'Grok' });
    expect(catalog.resolve('mistral')).toEqual({ kind: 'unknown' });
    expect(catalog.has('claude')).toBe(true);
    expect(catalog.has('codex')).toBe(true);
    expect(catalog.has('custom')).toBe(false);
  });

  it('forces Claude Code into its ask-before-acting mode', () => {
    expect(knownAgents.find((entry) => entry.id === 'claude')?.sessionMode).toBe('default');
  });

  it('starts Codex read-only, so writes ask through the gate', () => {
    const codex = knownAgents.find((entry) => entry.id === 'codex');
    expect(codex?.env).toEqual({ INITIAL_AGENT_MODE: 'read-only' });
    expect(codex?.install).toEqual({ kind: 'npm', package: '@agentclientprotocol/codex-acp' });
    expect(codex?.command).toBe('codex-acp');
  });

  it("keeps the owner's ~/.claude out of a Claude Code bot", () => {
    const claude = knownAgents.find((entry) => entry.id === 'claude');
    expect(claude?.sessionMeta).toMatchObject({
      claudeCode: {
        options: {
          settingSources: ['project'],
          disallowedTools: ['Workflow', 'ScheduleWakeup', 'ReportFindings'],
          settings: golemClaudeSettings(homedir()),
        },
      },
    });
  });

  it('turns off claude.ai connectors, skips home CLAUDE.md files, and caps tool outputs', () => {
    expect(golemClaudeSettings('/Users/sample')).toEqual({
      disableClaudeAiConnectors: true,
      bashOutputMaxChars: claudeBashOutputMaxChars,
      claudeMdExcludes: [
        '/Users/sample/CLAUDE.md',
        '/Users/sample/CLAUDE.local.md',
        '/Users/sample/.claude/CLAUDE.md',
        '/Users/sample/.claude/rules/**',
      ],
    });
    const claude = knownAgents.find((entry) => entry.id === 'claude');
    expect(claude?.env).toMatchObject({ MAX_MCP_OUTPUT_TOKENS: claudeMaxMcpOutputTokens });
  });

  it.each(knownAgents.map((entry) => [entry.id, entry] as const))(
    'spawns %s with its ask-mode args and env overlay, PWD, and no scrubbed key',
    async (_id, entry) => {
      const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
      const dir = mkdtempSync(path.join(scratch, 'wrap-'));
      const wrapper = path.join(dir, entry.command);
      writeFileSync(wrapper, `#!/bin/sh\nexec '${process.execPath}' '${fixture}' "$@"\n`);
      chmodSync(wrapper, 0o755);
      const resolved = agentCatalog({ PATH: dir }, path.join(scratch, 'acp')).resolve(entry.id);
      if (resolved.kind !== 'ready') {
        throw new Error(`not ready: ${resolved.kind}`);
      }
      vi.stubEnv('FAUVE_GATEWAY_TOKEN', 'secret');
      let text = '';
      try {
        for await (const chunk of resolved.provider.complete({
          botName: 'Nimbus',
          botId: 'bot-1',
          messages: [{ role: 'user', content: 'INFO' }],
        })) {
          text += typeof chunk === 'string' ? chunk : '';
        }
      } finally {
        vi.unstubAllEnvs();
      }
      const info = JSON.parse(text) as {
        argv: string[];
        mode: string | null;
        sessionMeta: unknown;
        env: Record<string, string>;
      };
      const picked = entryArgs(entry, wrapper);
      expect(info.argv).toEqual([...picked.args, ...(picked.serverArgs?.([]) ?? [])]);
      expect(info.mode).toBe(entry.sessionMode ?? null);
      expect(info.sessionMeta).toEqual(entry.sessionMeta ?? null);
      expect(info.env).toMatchObject(entry.env);
      expect(info.env['PWD']).toBe(path.join(scratch, 'acp', 'bot-1'));
      expect(Object.keys(info.env).filter((key) => key.startsWith('FAUVE_'))).toEqual([]);
    },
  );

  it('runs OpenCode as `opencode acp` with a private config home that asks before every tool', async () => {
    const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
    const tools = path.join(scratch, 'opencode-bin');
    mkdirSync(tools);
    const script = path.join(tools, 'opencode');
    writeFileSync(script, `#!/bin/sh\nexec "${process.execPath}" "${fixture}" "$@"\n`);
    chmodSync(script, 0o755);
    const root = path.join(scratch, 'opencode-acp');
    const resolved = agentCatalog({ PATH: tools }, root).resolve('opencode');
    if (resolved.kind !== 'ready') {
      throw new Error('opencode not resolved');
    }
    let text = '';
    for await (const chunk of resolved.provider.complete({
      botName: 'Nimbus',
      botId: 'b1',
      messages: [{ role: 'user', content: 'INFO' }],
    })) {
      text += typeof chunk === 'string' ? chunk : '';
    }
    const info = JSON.parse(text) as { argv: string[]; env: Record<string, string> };
    expect(info.argv).toEqual(['acp']);
    expect(info.env['XDG_CONFIG_HOME']).toBe(path.join(root, '_config'));
    const ask = { '*': 'ask', read: { '*': 'allow', '*.env': 'ask', '*.env.*': 'ask' } };
    expect(JSON.parse(info.env['OPENCODE_CONFIG_CONTENT'] ?? '{}')).toMatchObject({
      permission: ask,
      default_agent: 'build',
      agent: { build: { permission: ask }, plan: { permission: ask } },
      websearch: { provider: 'tinyfish' },
    });
    expect(JSON.parse(info.env['OPENCODE_PERMISSION'] ?? '{}')).toMatchObject(ask);
    expect(info.env['OPENCODE_DISABLE_PROJECT_CONFIG']).toBe('1');
    expect(info.env['OPENCODE_PURE']).toBe('1');
    expect(info.env['OPENCODE_DISABLE_EXTERNAL_SKILLS']).toBe('1');
  });

  it.each([
    ['vibe', 'vibe-acp', 'VIBE_HOME', '_vibe'],
    ['antigravity', 'agy', 'HOME', '_home'],
    ['grok', 'grok', 'HOME', '_grok'],
  ] as const)(
    'runs %s isolated, with a private %s outside the home and any git work tree',
    async (id, command, homeKey, folder) => {
      const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
      const tools = path.join(scratch, `${id}-bin`);
      mkdirSync(tools);
      const script = path.join(tools, command);
      writeFileSync(script, `#!/bin/sh\nexec "${process.execPath}" "${fixture}" "$@"\n`);
      chmodSync(script, 0o755);
      const root = path.join(scratch, `${id}-acp`);
      const resolved = agentCatalog({ PATH: tools }, root).resolve(id);
      if (resolved.kind !== 'ready') {
        throw new Error(`${id} not resolved`);
      }
      let text = '';
      for await (const chunk of resolved.provider.complete({
        botName: 'Nimbus',
        botId: 'b1',
        messages: [{ role: 'user', content: 'INFO' }],
      })) {
        text += typeof chunk === 'string' ? chunk : '';
      }
      const info = JSON.parse(text) as { env: Record<string, string> };
      const privateHome = path.join(root, folder);
      expect(info.env[homeKey]).toBe(privateHome);
      if (id === 'grok') {
        expect(info.env).toMatchObject({
          USERPROFILE: privateHome,
          GROK_HOME: path.join(privateHome, '.grok'),
          GROK_MEMORY: '0',
        });
      }
      expect(info.env['XDG_CONFIG_HOME']).toBe(path.join(root, '_config'));
      expect(privateHome.startsWith(homedir() + path.sep)).toBe(false);
      expect(insideGitWorkTree(privateHome)).toBe(false);
      const home = homedir();
      for (const value of Object.values(info.env)) {
        expect(value.startsWith(path.join(home, '.vibe') + path.sep)).toBe(false);
        expect(value.startsWith(path.join(home, '.gemini') + path.sep)).toBe(false);
      }
    },
  );

  it('targets the private Grok profile during npm install and update', async () => {
    const dir = mkdtempSync(path.join(scratch, 'npm-grok-'));
    const root = path.join(dir, 'acp');
    const log = path.join(dir, 'install-log');
    writeFileSync(
      path.join(dir, 'npm'),
      `#!/bin/sh
echo "$@ $GROK_HOME" >> '${log}'
printf '#!/bin/sh\n' > '${dir}/grok'
/bin/chmod +x '${dir}/grok'
`,
      { mode: 0o755 },
    );
    const catalog = agentCatalog({ PATH: dir, GROK_HOME: '/personal' }, root);
    expect(await catalog.install?.('grok')).toEqual({ kind: 'installed' });
    expect(await catalog.install?.('grok')).toEqual({ kind: 'installed' });
    const expected = 'install -g @xai-official/grok ' + path.join(root, '_grok', '.grok');
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([expected, expected]);
  });

  it('installs an agent with npm install -g and lists it as installed after', async () => {
    const npmBin = mkdtempSync(path.join(scratch, 'npm-'));
    const log = path.join(npmBin, 'args');
    writeFileSync(
      path.join(npmBin, 'npm'),
      `#!/bin/sh\necho "$@" >> '${log}'\nprintf '#!/bin/sh\\n' > '${npmBin}/opencode'\n/bin/chmod +x '${npmBin}/opencode'\n`,
    );
    chmodSync(path.join(npmBin, 'npm'), 0o755);
    const catalog = agentCatalog({ PATH: npmBin }, scratch);
    const both = [catalog.install?.('opencode'), catalog.install?.('opencode')];
    expect(both[0]).toBe(both[1]);
    expect(await both[0]).toEqual({ kind: 'installed' });
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
      'uninstall -g opencode-ai',
      'install -g @opencode/cli',
    ]);
    expect(catalog.list().find((agent) => agent.id === 'opencode')?.installed).toBe(true);
  });

  it("reads each installed agent's version from its npm package and the newest from the registry once", async () => {
    const root = mkdtempSync(path.join(scratch, 'versions-'));
    const opencodePkg = path.join(root, 'lib', 'node_modules', '@opencode', 'cli');
    mkdirSync(path.join(opencodePkg, 'bin'), { recursive: true });
    writeFileSync(
      path.join(opencodePkg, 'package.json'),
      JSON.stringify({ name: '@opencode/cli', version: '2.2.7' }),
    );
    fake(path.join(opencodePkg, 'bin'), 'opencode');
    const binDir = path.join(root, 'bin');
    mkdirSync(binDir);
    symlinkSync(path.join(opencodePkg, 'bin', 'opencode'), path.join(binDir, 'opencode'));
    fake(binDir, 'claude-agent-acp');
    const log = path.join(root, 'npm-args');
    writeFileSync(
      path.join(binDir, 'npm'),
      `#!/bin/sh\necho "$@" >> '${log}'\ncase "$1 $2" in\n  "view @opencode/cli") echo 2.3.0 ;;\n  install*|uninstall*) ;;\n  *) echo "E404" >&2; exit 1 ;;\nesac\n`,
    );
    chmodSync(path.join(binDir, 'npm'), 0o755);
    const catalog = agentCatalog({ PATH: binDir }, scratch);
    const expected = [
      { id: 'claude', version: null, latest: null },
      { id: 'opencode', version: '2.2.7', latest: '2.3.0' },
      { id: 'codex', version: null, latest: null },
      { id: 'antigravity', version: null, latest: null },
      { id: 'vibe', version: null, latest: null },
      { id: 'grok', version: null, latest: null },
    ];
    const lines = (): string[] => readFileSync(log, 'utf8').trim().split('\n').sort();
    expect(await Promise.all([catalog.versions?.(), catalog.versions?.()])).toEqual([
      expected,
      expected,
    ]);
    expect(await catalog.versions?.()).toEqual(expected);
    expect(lines()).toEqual([
      'view @agentclientprotocol/claude-agent-acp version',
      'view @opencode/cli version',
    ]);
    expect(await catalog.install?.('opencode')).toEqual({ kind: 'installed' });
    await catalog.versions?.();
    expect(lines()).toEqual([
      'install -g @opencode/cli',
      'uninstall -g opencode-ai',
      'view @agentclientprotocol/claude-agent-acp version',
      'view @opencode/cli version',
      'view @opencode/cli version',
    ]);
  });

  it('updates Claude Code even with a current adapter and uses it for the next turn', async () => {
    const home = mkdtempSync(path.join(scratch, 'claude-'));
    const pkg = path.join(home, 'adapter');
    mkdirSync(pkg);
    writeFileSync(
      path.join(pkg, 'package.json'),
      JSON.stringify({ name: '@agentclientprotocol/claude-agent-acp', version: '0.119.0' }),
    );
    const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
    const adapter = path.join(pkg, 'claude-agent-acp');
    writeFileSync(
      adapter,
      `#!/bin/sh
if [ "$1" = --cli ]; then
  if [ -n "$CLAUDE_CODE_EXECUTABLE" ]; then exec "$CLAUDE_CODE_EXECUTABLE" --version; fi
  echo '2.1.353 (Claude Code)'
  exit
fi
exec '${process.execPath}' '${fixture}'
`,
      { mode: 0o755 },
    );
    const runtime = path.join(home, '.fauve', 'claude-code', 'node_modules', '.bin', 'claude');
    writeFileSync(
      path.join(pkg, 'npm'),
      `#!/bin/sh
case "$*" in
  'view @agentclientprotocol/claude-agent-acp version') echo 0.119.0 ;;
  'view @anthropic-ai/claude-code version') echo 2.1.354 ;;
  'install -g @agentclientprotocol/claude-agent-acp') exit 0 ;;
  *'--prefix ${path.join(home, '.fauve', 'claude-code')}'*'@anthropic-ai/claude-code@latest')
    /bin/mkdir -p '${path.dirname(runtime)}'
    echo '#!/bin/sh' > '${runtime}'
    echo 'echo "2.1.354 (Claude Code)"' >> '${runtime}'
    /bin/chmod +x '${runtime}' ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o755 },
    );
    const env = { PATH: pkg, HOME: home };
    const catalog = agentCatalog(env, path.join(home, 'acp'));
    expect((await catalog.versions?.())?.[0]).toEqual({
      id: 'claude',
      version: '2.1.353',
      latest: '2.1.354',
    });
    expect(await catalog.install?.('claude')).toEqual({ kind: 'installed' });
    expect((await catalog.versions?.())?.[0]).toMatchObject({
      version: '2.1.354',
      latest: '2.1.354',
    });
    const resolved = catalog.resolve('claude');
    if (resolved.kind !== 'ready') throw new Error('Claude missing');
    let text = '';
    for await (const chunk of resolved.provider.complete({
      botName: 'Nimbus',
      botId: 'b1',
      messages: [{ role: 'user', content: 'INFO' }],
    })) {
      if (typeof chunk === 'string') text += chunk;
    }
    expect(JSON.parse(text)).toMatchObject({ env: { CLAUDE_CODE_EXECUTABLE: runtime } });
  });

  it('respects an explicit Claude runtime and reports a failed private install', async () => {
    const home = mkdtempSync(path.join(scratch, 'pin-'));
    fake(home, 'npm');
    fake(home, 'claude-agent-acp');
    const run = vi.fn(async (_file: string, args: readonly string[]) =>
      args.includes('--prefix')
        ? { ok: false as const, message: 'CLI download failed' }
        : { ok: true as const },
    );
    const install = (pin?: string) =>
      agentCatalog(
        { PATH: home, HOME: home, CLAUDE_CODE_EXECUTABLE: pin },
        scratch,
        undefined,
        undefined,
        undefined,
        { run },
      ).install?.('claude');
    expect(await install('/opt/tools/claude')).toEqual({ kind: 'installed' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(await install()).toEqual({ kind: 'failed', message: 'CLI download failed' });
  });

  it('refuses an install with no npm, a failing npm, or no package', async () => {
    expect(await agentCatalog({ PATH: '' }, scratch).install?.('claude')).toEqual({
      kind: 'prerequisite',
      tool: 'npm',
      message: 'npm is not on the host PATH. Install Node.js on the host, then try again.',
    });
    const failing = mkdtempSync(path.join(scratch, 'npm-'));
    writeFileSync(path.join(failing, 'npm'), '#!/bin/sh\necho "EACCES denied" >&2\nexit 1\n');
    chmodSync(path.join(failing, 'npm'), 0o755);
    expect(await agentCatalog({ PATH: failing }, scratch).install?.('claude')).toEqual({
      kind: 'failed',
      message: 'EACCES denied',
    });
    const custom = agentCatalog({ PATH: failing, FAUVE_ACP_COMMAND: '/bin/true' }, scratch);
    expect(await custom.install?.('custom')).toEqual({ kind: 'unknown' });
    expect(await custom.install?.('rogue')).toEqual({ kind: 'unknown' });
  });
});
