import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { agentCatalog } from './agent-catalog.js';
import {
  antigravityInstallerUrl,
  hostInstaller,
  installHint,
  uvInstallerUrl,
  validInstallMethod,
} from './agent-install.js';
import {
  agentSearchPath,
  forgetUvToolBinDirs,
  rememberInstalledUv,
  resolveOnPath,
} from './path-lookup.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-install-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  rememberInstalledUv(null);
  vi.unstubAllGlobals();
});

let folders = 0;
function folder(name: string): string {
  folders += 1;
  const dir = path.join(scratch, `${name}-${folders}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function script(file: string, body: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}`);
  chmodSync(file, 0o755);
  return file;
}

function fakeUv(dir: string, toolBin: string, log: string, fail = false): string {
  return script(
    path.join(dir, 'uv'),
    [
      `echo "$@" >> '${log}'`,
      'case "$1 $2" in',
      `  "tool dir") echo '${toolBin}' ;;`,
      fail
        ? '  "tool install") echo "error: No solution found for mistral-vibe" >&2; exit 2 ;;'
        : `  "tool install") /bin/mkdir -p '${toolBin}'; printf '#!/bin/sh\\n' > '${toolBin}/vibe-acp'; /bin/chmod +x '${toolBin}/vibe-acp' ;;`,
      'esac',
      '',
    ].join('\n'),
  );
}

const lines = (file: string): string[] =>
  existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];

describe('install methods', () => {
  it('shows the command an owner would type, and accepts only plain package names or https scripts', () => {
    expect(installHint({ kind: 'npm', package: '@agentclientprotocol/claude-agent-acp' })).toBe(
      'npm install -g @agentclientprotocol/claude-agent-acp',
    );
    expect(installHint({ kind: 'uv-tool', package: 'mistral-vibe', python: '3.14' })).toBe(
      'uv tool install --python 3.14 mistral-vibe',
    );
    expect(installHint({ kind: 'uv-tool', package: 'ruff' })).toBe('uv tool install ruff');
    expect(
      installHint({
        kind: 'script',
        url: antigravityInstallerUrl,
        hint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
      }),
    ).toBe('curl -fsSL https://antigravity.google/cli/install.sh | bash');
    expect(installHint(null)).toBeNull();
    expect(validInstallMethod({ kind: 'uv-tool', package: 'mistral-vibe', python: '3.14' })).toBe(
      true,
    );
    expect(
      validInstallMethod({
        kind: 'script',
        url: antigravityInstallerUrl,
        hint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
        args: ['--dir'],
        updateArgs: ['update'],
      }),
    ).toBe(true);
    for (const bad of ['--index-url=http://evil', 'a b', 'a;rm -rf /', '../x', '']) {
      expect(validInstallMethod({ kind: 'uv-tool', package: bad })).toBe(false);
      expect(validInstallMethod({ kind: 'npm', package: bad })).toBe(false);
    }
    expect(validInstallMethod({ kind: 'uv-tool', package: 'x', python: '3.14; id' })).toBe(false);
    expect(validInstallMethod({ kind: 'npm', package: 'x', replaces: ['-g'] })).toBe(false);
    expect(
      validInstallMethod({
        kind: 'script',
        url: 'http://antigravity.google/cli/install.sh',
        hint: 'curl',
      }),
    ).toBe(false);
    expect(
      validInstallMethod({
        kind: 'script',
        url: 'https://user:pass@antigravity.google/cli/install.sh',
        hint: 'curl',
      }),
    ).toBe(false);
    expect(
      validInstallMethod({
        kind: 'script',
        url: antigravityInstallerUrl,
        hint: '   ',
      }),
    ).toBe(false);
    expect(
      validInstallMethod({
        kind: 'script',
        url: antigravityInstallerUrl,
        hint: 'curl',
        args: ['--skip-path;rm'],
      }),
    ).toBe(false);
    expect(
      validInstallMethod({
        kind: 'script',
        url: antigravityInstallerUrl,
        hint: 'curl',
        updateArgs: ['update && id'],
      }),
    ).toBe(false);
  });

  it('refuses to run a method whose names are not plain', async () => {
    const run = (): Promise<{ ok: true }> => {
      throw new Error('ran');
    };
    const installer = hostInstaller({ PATH: '' }, { run });
    expect(
      await installer.install({ kind: 'uv-tool', package: '--with=evil' }, 'vibe-acp', 'Vibe'),
    ).toEqual({ kind: 'unknown' });
  });
});

describe('agent lookup beyond the gateway PATH', () => {
  it("finds a command in ~/.local/bin, UV_TOOL_BIN_DIR, and uv's own tool bin folder", () => {
    const home = folder('home');
    const local = path.join(home, '.local', 'bin');
    script(path.join(local, 'vibe-acp'), '');
    const launchd = folder('launchd');
    expect(resolveOnPath('vibe-acp', launchd)).toBeNull();
    expect(resolveOnPath('vibe-acp', agentSearchPath({ PATH: launchd, HOME: home }))).toBe(
      path.join(local, 'vibe-acp'),
    );
    expect(agentSearchPath({ PATH: launchd })).toBe(launchd);
    const toolDir = folder('uv-tool-bin');
    expect(agentSearchPath({ PATH: launchd, UV_TOOL_BIN_DIR: toolDir })).toBe(
      [launchd, toolDir].join(path.delimiter),
    );
    const elsewhere = folder('uv-says');
    const log = path.join(folder('log'), 'uv');
    fakeUv(local, elsewhere, log);
    forgetUvToolBinDirs();
    const search = agentSearchPath({ PATH: launchd, HOME: home });
    expect(search.split(path.delimiter)).toEqual([launchd, local, elsewhere]);
    agentSearchPath({ PATH: launchd, HOME: home });
    expect(lines(log)).toEqual(['tool dir --bin']);
  });

  it('lists an agent installed in a user bin folder as installed, and runs it from there', () => {
    const home = folder('home');
    script(path.join(home, '.local', 'bin', 'vibe-acp'), '');
    const catalog = agentCatalog({ PATH: folder('launchd'), HOME: home }, folder('acp'));
    expect(catalog.list().find((agent) => agent.id === 'vibe')?.installed).toBe(true);
    expect(catalog.resolve('vibe').kind).toBe('ready');
  });
});

describe('installing a uv tool', () => {
  it("runs uv tool install with the catalog arguments, and finds the tool in uv's bin folder", async () => {
    const uvDir = folder('uv');
    const toolBin = folder('tools');
    const log = path.join(folder('log'), 'uv');
    fakeUv(uvDir, toolBin, log);
    const catalog = agentCatalog({ PATH: uvDir }, folder('acp'));
    expect(catalog.list().find((agent) => agent.id === 'vibe')).toMatchObject({
      installed: false,
      installable: true,
      installMethod: 'uv-tool',
    });
    const both = [catalog.install?.('vibe'), catalog.install?.('vibe')];
    expect(both[0]).toBe(both[1]);
    expect(await both[0]).toEqual({ kind: 'installed' });
    expect(lines(log).filter((line) => line.startsWith('tool install'))).toEqual([
      'tool install --upgrade --python 3.14 mistral-vibe',
    ]);
    expect(catalog.list().find((agent) => agent.id === 'vibe')?.installed).toBe(true);
    expect(catalog.resolve('vibe').kind).toBe('ready');
  });

  it("answers uv's own error when the tool install fails", async () => {
    const uvDir = folder('uv');
    fakeUv(uvDir, folder('tools'), path.join(folder('log'), 'uv'), true);
    expect(await agentCatalog({ PATH: uvDir }, folder('acp')).install?.('vibe')).toEqual({
      kind: 'failed',
      message: 'error: No solution found for mistral-vibe',
    });
  });

  it('installs uv with Homebrew first when the host has none', async () => {
    const brewDir = folder('homebrew-bin');
    const toolBin = folder('tools');
    const uvLog = path.join(folder('log'), 'uv');
    const brewLog = path.join(folder('log'), 'brew');
    const uvSource = fakeUv(folder('uv-src'), toolBin, uvLog);
    script(
      path.join(brewDir, 'brew'),
      `echo "$@ auto-update=$HOMEBREW_NO_AUTO_UPDATE" >> '${brewLog}'\n/bin/cp '${uvSource}' '${brewDir}/uv'\n`,
    );
    const download = (): Promise<string> => Promise.reject(new Error('must not download'));
    const catalog = agentCatalog(
      { PATH: folder('launchd') },
      folder('acp'),
      undefined,
      undefined,
      undefined,
      {
        brewDirs: [brewDir],
        download,
      },
    );
    expect(await catalog.install?.('vibe')).toEqual({ kind: 'installed' });
    expect(lines(brewLog)).toEqual(['install uv auto-update=1']);
    expect(lines(uvLog)).toContain('tool install --upgrade --python 3.14 mistral-vibe');
    expect(catalog.list().find((agent) => agent.id === 'vibe')?.installed).toBe(true);
  });

  it("falls back to Astral's installer, run with no shell line and no profile edits", async () => {
    const home = folder('home');
    const toolBin = path.join(home, '.local', 'bin');
    const uvLog = path.join(folder('log'), 'uv');
    const installerLog = path.join(folder('log'), 'installer');
    const uvSource = fakeUv(folder('uv-src'), toolBin, uvLog);
    const asked: string[] = [];
    const brewDir = folder('homebrew-bin');
    script(path.join(brewDir, 'brew'), 'echo "Error: brew is broken" >&2\nexit 1\n');
    const download = (url: string): Promise<string> => {
      asked.push(url);
      return Promise.resolve(
        `#!/bin/sh\necho "no-modify=$UV_NO_MODIFY_PATH" >> '${installerLog}'\n/bin/mkdir -p '${toolBin}'\n/bin/cp '${uvSource}' '${toolBin}/uv'\n`,
      );
    };
    const catalog = agentCatalog(
      { PATH: folder('launchd'), HOME: home },
      folder('acp'),
      undefined,
      undefined,
      undefined,
      { brewDirs: [brewDir], download },
    );
    const both = [catalog.install?.('vibe'), catalog.install?.('vibe')];
    expect(await both[0]).toEqual({ kind: 'installed' });
    expect(asked).toEqual([uvInstallerUrl]);
    expect(lines(installerLog)).toEqual(['no-modify=1']);
    expect(catalog.list().find((agent) => agent.id === 'vibe')?.installed).toBe(true);
  });

  it('answers a typed prerequisite error when uv cannot be installed', async () => {
    const brewDir = folder('homebrew-bin');
    script(path.join(brewDir, 'brew'), 'echo "Error: no bottle for uv" >&2\nexit 1\n');
    const installer = hostInstaller(
      { PATH: folder('launchd') },
      {
        brewDirs: [brewDir],
        download: () => Promise.resolve('<html>captive portal</html>'),
      },
    );
    expect(
      await installer.install({ kind: 'uv-tool', package: 'mistral-vibe' }, 'vibe-acp', 'Vibe'),
    ).toEqual({
      kind: 'prerequisite',
      tool: 'uv',
      message:
        'uv is not installed on the host and could not be installed (Homebrew: Error: no bottle' +
        ' for uv; Astral installer: the uv installer is not a shell script). Install uv on the' +
        ' host (brew install uv), then try again.',
    });
  });

  it('downloads and runs an official script installer, and updates when already on PATH', async () => {
    const home = folder('home');
    const localBin = path.join(home, '.local', 'bin');
    const installLog = path.join(folder('log'), 'agy-install');
    const updateLog = path.join(folder('log'), 'agy-update');
    const asked: string[] = [];
    const method = {
      kind: 'script' as const,
      url: antigravityInstallerUrl,
      hint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
      updateArgs: ['update'] as const,
    };

    const installer = hostInstaller(
      { PATH: '/bin:/usr/bin', HOME: home },
      {
        download: (url) => {
          asked.push(url);
          return Promise.resolve(
            [
              '#!/bin/sh',
              `echo "args=$*" >> '${installLog}'`,
              `/bin/mkdir -p '${localBin}'`,
              `/bin/cat > '${localBin}/agy' <<'EOF'`,
              '#!/bin/sh',
              `echo "update=$*" >> '${updateLog}'`,
              'EOF',
              `/bin/chmod +x '${localBin}/agy'`,
              '',
            ].join('\n'),
          );
        },
      },
    );
    expect(await installer.install(method, 'agy', 'Antigravity')).toEqual({ kind: 'installed' });
    expect(asked).toEqual([antigravityInstallerUrl]);
    expect(lines(installLog)).toEqual(['args=']);
    expect(lines(updateLog)).toEqual([]);

    expect(await installer.install(method, 'agy', 'Antigravity')).toEqual({ kind: 'installed' });
    expect(asked).toEqual([antigravityInstallerUrl]);
    expect(lines(updateLog)).toEqual(['update=update']);

    const badDownload = hostInstaller(
      { PATH: '/bin:/usr/bin', HOME: folder('empty-home') },
      { download: () => Promise.resolve('<html>captive portal</html>') },
    );
    expect(await badDownload.install(method, 'agy', 'Antigravity')).toEqual({
      kind: 'failed',
      message: 'the installer is not a shell script',
    });
  });
});

describe('Antigravity and Vibe updates', () => {
  it('checks both releases, runs the matching updater and refreshes only its version', async () => {
    const home = folder('home');
    const bin = path.join(home, '.local', 'bin');
    const agyVersion = path.join(home, 'agy-version');
    const vibeVersion = path.join(home, 'vibe-version');
    writeFileSync(agyVersion, '1.5.28');
    writeFileSync(vibeVersion, '2.13.0');
    script(
      path.join(bin, 'agy'),
      `
      case "$*" in
        --version) /bin/cat '${agyVersion}' ;;
        update) echo 1.5.31 > '${agyVersion}' ;;
        *) exit 1 ;;
      esac`,
    );
    script(path.join(bin, 'vibe-acp'), 'exit 1');
    script(
      path.join(bin, 'vibe'),
      `[ "$*" = --version ] && echo "vibe $(/bin/cat '${vibeVersion}')"`,
    );
    script(
      path.join(bin, 'uv'),
      `
      case "$*" in
        "tool dir --bin") echo '${bin}' ;;
        "tool install --upgrade --python 3.14 mistral-vibe") echo 3.2.4 > '${vibeVersion}' ;;
        *) exit 1 ;;
      esac`,
    );
    const releases = vi.fn(async (url: string) => {
      if (url === 'https://pypi.org/pypi/mistral-vibe/json') {
        return Response.json({ info: { version: '3.2.4' } });
      }
      if (
        url.endsWith(
          `/manifests/${process.platform}_${process.arch === 'x64' ? 'amd64' : process.arch}.json`,
        )
      ) {
        return Response.json({ version: '1.5.31' });
      }
      throw new Error('unexpected release source');
    });
    vi.stubGlobal('fetch', releases);
    const catalog = agentCatalog({ HOME: home, PATH: folder('launchd') }, folder('acp'));
    const before = await catalog.versions?.();
    expect(before).toContainEqual({ id: 'antigravity', version: '1.5.28', latest: '1.5.31' });
    expect(before).toContainEqual({ id: 'vibe', version: '2.13.0', latest: '3.2.4' });
    await catalog.versions?.();
    expect(releases).toHaveBeenCalledTimes(2);
    expect(await catalog.install?.('antigravity')).toEqual({ kind: 'installed' });
    expect(await catalog.versions?.()).toContainEqual({
      id: 'antigravity',
      version: '1.5.31',
      latest: '1.5.31',
    });
    expect(releases).toHaveBeenCalledTimes(3);
    expect(await catalog.install?.('vibe')).toEqual({ kind: 'installed' });
    expect(await catalog.versions?.()).toContainEqual({
      id: 'vibe',
      version: '3.2.4',
      latest: '3.2.4',
    });
    expect(releases).toHaveBeenCalledTimes(4);
  });

  it('keeps installed versions when offline and rejects unexpected output per agent', async () => {
    const bin = folder('bin');
    script(path.join(bin, 'agy'), 'echo 1.5.28');
    script(path.join(bin, 'vibe-acp'), 'exit 1');
    script(path.join(bin, 'vibe'), 'echo "unexpected 2.13.0"');
    const releases = vi.fn(async (url: string) => {
      if (url.startsWith('https://pypi.org/')) {
        return Response.json({ info: { version: 'not a version' } });
      }
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', releases);
    const catalog = agentCatalog({ PATH: bin }, folder('acp'));
    const versions = await catalog.versions?.();
    expect(versions).toContainEqual({ id: 'antigravity', version: '1.5.28', latest: null });
    expect(versions).toContainEqual({ id: 'vibe', version: null, latest: null });
    await catalog.versions?.();
    expect(releases).toHaveBeenCalledTimes(2);
  });
});
