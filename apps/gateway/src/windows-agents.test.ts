import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { allowlistedEnv } from './acp-provider.js';
import { agentCatalog } from './agent-catalog.js';
import { hostInstaller, uvWindowsInstallerUrl } from './agent-install.js';
import { claudePrefix, managedClaude } from './claude-runtime.js';
import {
  agentSearchPath,
  envHome,
  envPath,
  forgetUvToolBinDirs,
  rememberInstalledUv,
  resolveOnPath,
  spawnTarget,
  withPath,
} from './path-lookup.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-win-agents-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  rememberInstalledUv(null);
  forgetUvToolBinDirs();
});

let counter = 0;
function makeDir(name: string): string {
  counter += 1;
  const dir = path.join(scratch, `${name}-${counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function nativeClaude(home: string, arch: string): string {
  const modules = path.join(claudePrefix({ USERPROFILE: home }), 'node_modules');
  return path.join(modules, '@anthropic-ai', `claude-code-win32-${arch}`, 'claude.exe');
}

function writeClaudeShim(home: string): void {
  const bin = path.join(claudePrefix({ USERPROFILE: home }), 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'claude.cmd'), '@ECHO OFF\r\n');
}

describe('Windows PATH resolution and shim spawning', () => {
  it('resolves .exe and .cmd on Windows and skips extensionless POSIX shims', () => {
    const dir = makeDir('bin');
    writeFileSync(path.join(dir, 'npm.cmd'), '@ECHO OFF\r\n');
    writeFileSync(path.join(dir, 'claude-agent-acp'), '#!/bin/sh\n');
    writeFileSync(path.join(dir, 'claude-agent-acp.cmd'), '@ECHO OFF\r\n');
    writeFileSync(path.join(dir, 'only-posix'), '#!/bin/sh\n');
    writeFileSync(path.join(dir, 'tool.cmd'), '@ECHO OFF\r\n');
    writeFileSync(path.join(dir, 'tool.exe'), 'MZ');

    expect(resolveOnPath('npm', dir, { platform: 'win32' })).toBe(path.join(dir, 'npm.cmd'));
    expect(resolveOnPath('claude-agent-acp', dir, { platform: 'win32' })).toBe(
      path.join(dir, 'claude-agent-acp.cmd'),
    );
    expect(resolveOnPath('only-posix', dir, { platform: 'win32' })).toBeNull();
    expect(resolveOnPath('tool', dir, { platform: 'win32' })).toBe(path.join(dir, 'tool.exe'));
    expect(resolveOnPath('npm.cmd', dir, { platform: 'win32' })).toBe(path.join(dir, 'npm.cmd'));
  });

  it('reads mixed-case Path and USERPROFILE on Windows', () => {
    const bin = makeDir('win-path');
    const home = makeDir('win-home');
    const localBin = path.join(home, '.local', 'bin');
    mkdirSync(localBin, { recursive: true });

    const env: NodeJS.ProcessEnv = { Path: bin, USERPROFILE: home };
    expect(envPath(env)).toBe(bin);
    expect(envHome(env)).toBe(home);
    expect(withPath(env, `${bin};${localBin}`)).toEqual({
      USERPROFILE: home,
      PATH: `${bin};${localBin}`,
    });
    expect(agentSearchPath(env, { platform: 'win32' })).toBe(`${bin};${localBin}`);
    expect(claudePrefix(env)).toBe(path.join(home, '.fauve', 'claude-code'));
  });

  it('unwraps bundled npm.cmd and npm cmd-shim scripts directly to node without cmd.exe', () => {
    const nodeDir = makeDir('bundled-node');
    const nodeExe = path.join(nodeDir, 'node.exe');
    const npmCmd = path.join(nodeDir, 'npm.cmd');
    const npmCli = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    mkdirSync(path.dirname(npmCli), { recursive: true });
    writeFileSync(nodeExe, 'MZ');
    writeFileSync(npmCmd, '@ECHO OFF\r\n');
    writeFileSync(npmCli, '// npm cli\n');

    expect(spawnTarget(npmCmd, ['install', '-g', 'pkg'], { platform: 'win32' })).toEqual({
      command: nodeExe,
      args: [npmCli, 'install', '-g', 'pkg'],
      windowsHide: true,
    });

    const globalDir = makeDir('npm-global');
    const agentCmd = path.join(globalDir, 'claude-agent-acp.cmd');
    const agentJs = path.join(
      globalDir,
      'node_modules',
      '@agentclientprotocol',
      'claude-agent-acp',
      'dist',
      'index.js',
    );
    mkdirSync(path.dirname(agentJs), { recursive: true });
    writeFileSync(agentJs, '// acp\n');
    writeFileSync(
      agentCmd,
      [
        '@ECHO off',
        'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@agentclientprotocol\\claude-agent-acp\\dist\\index.js" %*',
      ].join('\r\n'),
    );

    expect(
      spawnTarget(agentCmd, ['--cli', '--version'], { platform: 'win32', node: nodeExe }),
    ).toEqual({
      command: nodeExe,
      args: [agentJs, '--cli', '--version'],
      windowsHide: true,
    });
  });

  it('refuses path traversal in .cmd shims and safely falls back to cmd.exe', () => {
    const dir = makeDir('custom-cmd');
    const outside = path.join(scratch, 'escape.js');
    writeFileSync(outside, '// nope');
    const customCmd = path.join(dir, 'custom.cmd');
    writeFileSync(customCmd, '"%_prog%" "%dp0%\\..\\escape.js" %*\r\n');

    const target = spawnTarget(customCmd, ['hello world', '100%'], {
      platform: 'win32',
      comspec: 'C:\\Windows\\System32\\cmd.exe',
    });
    expect(target.command).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(target.windowsHide).toBe(true);
    expect(target.windowsVerbatimArguments).toBe(true);
    expect(target.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    expect(target.args[3]).toContain('"hello world"');
    expect(target.args[3]).toContain('"100%%"');

    expect(() => spawnTarget(customCmd, ['bad\nwhoami'], { platform: 'win32' })).toThrow(
      /line breaks/,
    );
  });

  it('keeps native .exe direct on Windows and leaves Unix commands untouched', () => {
    expect(spawnTarget('C:\\tools\\uv.exe', ['--version'], { platform: 'win32' })).toEqual({
      command: 'C:\\tools\\uv.exe',
      args: ['--version'],
      windowsHide: true,
    });
    expect(
      spawnTarget('/usr/local/bin/claude-agent-acp', ['--help'], { platform: 'linux' }),
    ).toEqual({
      command: '/usr/local/bin/claude-agent-acp',
      args: ['--help'],
    });
  });
});

describe('Windows allowlistedEnv', () => {
  it('keeps required Windows system/user vars case-insensitively and drops secrets', () => {
    const env = allowlistedEnv(
      {
        Path: 'C:\\node;C:\\Windows\\System32',
        SystemRoot: 'C:\\Windows',
        ComSpec: 'C:\\Windows\\System32\\cmd.exe',
        USERPROFILE: 'C:\\Users\\Alice',
        APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming',
        LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local',
        TEMP: 'C:\\Temp',
        PATHEXT: '.COM;.EXE;.BAT;.CMD',
        FAUVE_GATEWAY_TOKEN: 'secret-token',
        OPENAI_API_KEY: 'sk-secret',
        ANTHROPIC_API_KEY: 'sk-ant-secret',
      },
      'win32',
    );
    expect(env).toEqual({
      PATH: 'C:\\node;C:\\Windows\\System32',
      SystemRoot: 'C:\\Windows',
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      USERPROFILE: 'C:\\Users\\Alice',
      APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local',
      TEMP: 'C:\\Temp',
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
    });
  });
});

describe('Windows on-demand provider installation', () => {
  it('installs Claude Code via npm.cmd using USERPROFILE and verifies .cmd binaries', async () => {
    const nodeDir = makeDir('node');
    const globalDir = makeDir('npm-global');
    const home = makeDir('userprofile');
    const npmCmd = path.join(nodeDir, 'npm.cmd');
    writeFileSync(npmCmd, '@ECHO OFF\r\n');

    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const installer = hostInstaller(
      { Path: `${nodeDir};${globalDir}`, USERPROFILE: home },
      {
        platform: 'win32',
        run: async (file, args) => {
          calls.push({ file, args });
          if (args.includes('@agentclientprotocol/claude-agent-acp')) {
            writeFileSync(path.join(globalDir, 'claude-agent-acp.cmd'), '@ECHO OFF\r\n');
          }
          if (args.some((arg) => arg.startsWith('@anthropic-ai/claude-code'))) {
            writeClaudeShim(home);
            mkdirSync(path.dirname(nativeClaude(home, 'x64')), { recursive: true });
            writeFileSync(nativeClaude(home, 'x64'), 'MZ');
          }
          return { ok: true };
        },
      },
    );

    const outcome = await installer.install(
      { kind: 'npm', package: '@agentclientprotocol/claude-agent-acp' },
      'claude-agent-acp',
      'Claude Code',
    );
    expect(outcome).toEqual({ kind: 'installed' });
    expect(calls.map((call) => call.file)).toEqual([npmCmd, npmCmd]);
    expect(managedClaude({ USERPROFILE: home }, 'win32')).toBe(nativeClaude(home, 'x64'));
  });

  it('never hands the adapter a claude.cmd, whose target stays a placeholder without npm scripts', () => {
    const home = makeDir('shim-only');
    writeClaudeShim(home);
    expect(managedClaude({ USERPROFILE: home }, 'win32')).toBeNull();

    mkdirSync(path.dirname(nativeClaude(home, 'arm64')), { recursive: true });
    writeFileSync(nativeClaude(home, 'arm64'), 'MZ');
    expect(managedClaude({ USERPROFILE: home }, 'win32')).toBe(nativeClaude(home, 'arm64'));
  });

  it('downloads uv via Astral PowerShell script on Windows and installs mistral-vibe', async () => {
    const sysDir = makeDir('ps-bin');
    const home = makeDir('ps-home');
    const localBin = path.join(home, '.local', 'bin');
    const psExe = path.join(sysDir, 'powershell.exe');
    writeFileSync(psExe, 'MZ');

    const downloaded: string[] = [];
    const runs: Array<{ file: string; args: readonly string[] }> = [];
    const installer = hostInstaller(
      { Path: sysDir, USERPROFILE: home },
      {
        platform: 'win32',
        download: async (url) => {
          downloaded.push(url);
          return '$ErrorActionPreference = "Stop"\n';
        },
        run: async (file, args) => {
          runs.push({ file, args });
          if (file === psExe) {
            mkdirSync(localBin, { recursive: true });
            writeFileSync(path.join(localBin, 'uv.exe'), 'MZ');
          } else if (file === path.join(localBin, 'uv.exe')) {
            writeFileSync(path.join(localBin, 'vibe-acp.exe'), 'MZ');
          }
          return { ok: true };
        },
      },
    );

    const outcome = await installer.install(
      { kind: 'uv-tool', package: 'mistral-vibe', python: '3.14' },
      'vibe-acp',
      'Mistral Vibe',
    );
    expect(outcome).toEqual({ kind: 'installed' });
    expect(downloaded).toEqual([uvWindowsInstallerUrl]);
    expect(runs[0]?.file).toBe(psExe);
    expect(runs[0]?.args.slice(0, 4)).toEqual([
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
    ]);
    expect(runs[1]).toEqual({
      file: path.join(localBin, 'uv.exe'),
      args: ['tool', 'install', '--upgrade', '--python', '3.14', 'mistral-vibe'],
    });
  });

  it('reads npm package version beside a non-symlink shim', async () => {
    const globalDir = makeDir('global-ver');
    const shim = path.join(globalDir, 'codex-acp');
    const manifest = path.join(
      globalDir,
      'node_modules',
      '@agentclientprotocol',
      'codex-acp',
      'package.json',
    );
    mkdirSync(path.dirname(manifest), { recursive: true });
    writeFileSync(shim, '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(
      manifest,
      JSON.stringify({ name: '@agentclientprotocol/codex-acp', version: '2.14.0' }),
    );

    const catalog = agentCatalog({ PATH: globalDir }, makeDir('acp-root'));
    const versions = await catalog.versions?.();
    expect(versions).toContainEqual({ id: 'codex', version: '2.14.0', latest: null });
  });
});
