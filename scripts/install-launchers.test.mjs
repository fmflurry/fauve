import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const repo = 'https://github.com/fmflurry/fauve.git';
const launchers = [
  { shell: 'sh', script: 'install.sh', args: ['-s', '--'] },
  {
    shell: 'pwsh',
    script: 'install.ps1',
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '& ([scriptblock]::Create([Console]::In.ReadToEnd()))',
    ],
  },
];

for (const { shell, script, args } of launchers) {
  describe(script, { skip: spawnSync(shell, ['--version']).error?.code === 'ENOENT' }, () => {
    const input = readFileSync(join(import.meta.dirname, script), 'utf8');
    function setup(t) {
      const home = mkdtempSync(join(tmpdir(), 'fauve installer '));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      const dir = join(home, 'fauve');
      const env = {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        FAUVE_DIR: '',
        FAUVE_REPO_URL: '',
        PROCESSOR_ARCHITECTURE: 'AMD64',
        PROCESSOR_ARCHITEW6432: '',
        LOCALAPPDATA: join(home, 'Local'),
        XDG_DATA_HOME: join(home, 'Data'),
      };
      const run = (...flags) => {
        // pwsh -Command parses the remaining arguments as PowerShell source.
        const argv =
          shell === 'pwsh' ? flags.map((flag) => `'${flag.replaceAll("'", "''")}'`) : flags;
        return spawnSync(shell, [...args, ...argv], { cwd: home, env, input, encoding: 'utf8' });
      };
      return { home, dir, env, run };
    }

    it('defaults to a prebuilt client, even when passed an older client-only command', (t) => {
      const { home, dir, run } = setup(t);
      for (const flags of [[], ['--client-only', '--dir', dir, '--yes']]) {
        const result = run(...flags, '--dry-run');
        assert.equal(result.status, 0, result.stderr);
        assert.match(
          result.stdout,
          /fauve\/releases\/download\/client-v\d+\.\d+\.\d+\/Fauve-Client-/,
        );
        assert.doesNotMatch(result.stdout, /git clone|pnpm|Rust|Node\.js/);
      }
      assert.equal(existsSync(dir), false);
      assert.equal(existsSync(join(home, 'Local')), false);
      assert.equal(existsSync(join(home, 'Data')), false);
    });

    it('keeps the public repository available to the source wizard', (t) => {
      const { dir, run } = setup(t);
      const result = run('--source', '--dry-run');
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes(repo), result.stdout);
      assert.ok(result.stdout.includes(dir), result.stdout);
      assert.equal(existsSync(dir), false);
    });

    it('refuses to install over an unrelated folder, including hidden files', (t) => {
      const { dir, run } = setup(t);
      mkdirSync(dir);
      const file = join(dir, '.keep');
      writeFileSync(file, 'original');
      const result = run('--source');
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /not a Fauve checkout/);
      assert.equal(readFileSync(file, 'utf8'), 'original');
    });

    it('clones once, passes flags to the wizard and reuses the checkout', (t) => {
      const { home, dir, env, run } = setup(t);
      const source = join(home, 'source');
      mkdirSync(join(source, 'scripts'), { recursive: true });
      writeFileSync(
        join(source, 'scripts', 'install-lib.mjs'),
        'export const supportsBuildNode = () => true;',
      );
      writeFileSync(
        join(source, 'scripts', 'install.mjs'),
        'console.log(process.argv.slice(2).join(" "));',
      );
      const git = (...args) => execFileSync('git', args, { cwd: source, env });
      git('init', '--quiet');
      git('add', 'scripts');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Fixture');
      env.FAUVE_REPO_URL = source;
      const first = run('--gateway-only', '--yes', '--port', '5491');
      assert.equal(first.status, 0, first.stderr);
      assert.match(first.stdout, /--gateway-only --yes --port 5491/);
      writeFileSync(join(dir, 'scripts', 'install.mjs'), 'console.log("kept local edit");');
      const second = run('--source');
      assert.equal(second.status, 0, second.stderr);
      assert.match(second.stdout, /kept local edit/);
    });
  });
}

describe('prebuilt client', () => {
  function fixture(t) {
    const home = mkdtempSync(join(tmpdir(), 'Fauve downloads '));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      PATH: home + ':' + process.env.PATH,
      DISPLAY: ':1',
      XDG_DATA_HOME: join(home, 'Desktop apps'),
      XDG_STATE_HOME: join(home, 'State'),
      LOCALAPPDATA: join(home, 'Local'),
      PROCESSOR_ARCHITEW6432: '',
      PROCESSOR_ARCHITECTURE: 'AMD64',
    };
    function stub(name, script) {
      writeFileSync(join(home, name), '#!/bin/sh\nset -eu\n' + script, { mode: 0o755 });
    }
    const run = (...args) =>
      spawnSync('sh', ['-s', '--', ...args], {
        env,
        cwd: home,
        encoding: 'utf8',
        input: readFileSync(join(import.meta.dirname, 'install.sh'), 'utf8'),
      });
    return { env, home, run, stub };
  }

  it(
    'unpacks a verified AppImage without FUSE and keeps the installed app on a bad update',
    { skip: process.platform !== 'linux' },
    async (t) => {
      const { env, home, run, stub } = fixture(t);
      const asset = 'Fauve-Client-linux-x64.AppImage';
      stub('uname', 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi');
      stub('curl', 'cp "$HOME/${4##*/}" "$6"');
      stub('nohup', 'exec "$@"');
      stub(
        asset,
        `test "$1" = --appimage-extract
mkdir squashfs-root
printf '%s\\n' '#!/bin/sh' 'echo opened > "$HOME/launched"' > squashfs-root/AppRun
chmod +x squashfs-root/AppRun`,
      );
      writeFileSync(join(home, 'SHA256SUMS'), execFileSync('sha256sum', [asset], { cwd: home }));
      const first = run('--yes');
      assert.equal(first.status, 0, first.stderr);
      const app = join(env.XDG_DATA_HOME, 'fauve-client', 'AppRun');
      const entry = join(env.XDG_DATA_HOME, 'applications', 'app.fauve.client.desktop');
      assert.ok(readFileSync(entry, 'utf8').includes(`Exec="${app}"`));
      assert.equal(existsSync(join(home, 'launched')), false);
      const second = run();
      assert.equal(second.status, 0, second.stderr);
      const launched = join(home, 'launched');
      for (let i = 0; i < 100 && !existsSync(launched); i++) await delay(10);
      assert.equal(readFileSync(launched, 'utf8').trim(), 'opened');
      stub('nohup', 'echo "Missing graphics library" >&2; exit 127');
      const missing = run();
      assert.notEqual(missing.status, 0);
      assert.match(missing.stderr, /Missing graphics library/);
      assert.match(missing.stderr, /could not start/);
      const previous = readFileSync(app);
      writeFileSync(join(home, asset), 'tampered');
      const broken = run();
      assert.notEqual(broken.status, 0);
      assert.match(broken.stderr, /checksum mismatch/);
      assert.deepEqual(readFileSync(app), previous);
      assert.equal(existsSync(join(home, 'fauve')), false);
    },
  );

  it(
    'rejects a corrupt Windows download before replacing an installed client',
    { skip: spawnSync('pwsh', ['--version']).error?.code === 'ENOENT' },
    (t) => {
      const { env, home } = fixture(t);
      const folder = join(env.LOCALAPPDATA, 'Fauve Client');
      mkdirSync(folder, { recursive: true });
      const app = join(folder, 'Fauve Client.exe');
      writeFileSync(app, 'original');
      const result = spawnSync(
        'pwsh',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `function Invoke-RestMethod { '${'0'.repeat(64)} *Fauve-Client-windows-x64.exe' }
      function Invoke-WebRequest { param($Uri,$OutFile,[switch]$UseBasicParsing) Set-Content -LiteralPath $OutFile -Value tampered }
      & ([scriptblock]::Create([Console]::In.ReadToEnd()))`,
        ],
        {
          env,
          cwd: home,
          encoding: 'utf8',
          input: readFileSync(join(import.meta.dirname, 'install.ps1'), 'utf8'),
        },
      );
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /checksum mismatch/);
      assert.equal(readFileSync(app, 'utf8'), 'original');
    },
  );
});
