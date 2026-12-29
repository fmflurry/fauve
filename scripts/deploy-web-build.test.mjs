import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deployWebBuild } from './deploy-web-build.mjs';

const scriptPath = join(resolve(dirname(fileURLToPath(import.meta.url))), 'deploy-web-build.mjs');
const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeDesktop() {
  const root = mkdtempSync(join(tmpdir(), 'fauve-deploy-web-'));
  roots.push(root);
  const desktop = join(root, 'desktop');
  const browser = join(desktop, 'dist', 'desktop', 'browser');
  mkdirSync(browser, { recursive: true });
  writeFileSync(join(browser, 'index.html'), '<html><head></head><body>old</body></html>');
  writeFileSync(join(browser, 'main-OLD.js'), 'old');
  writeFileSync(join(desktop, 'dist', 'desktop', '3rdpartylicenses.txt'), 'old licenses');
  return { desktop, distDir: join(desktop, 'dist', 'desktop'), browser };
}

function writeBuild(staging, label) {
  mkdirSync(join(staging, 'browser'), { recursive: true });
  writeFileSync(
    join(staging, 'browser', 'index.html'),
    `<html><head></head><body>${label}</body></html>`,
  );
  writeFileSync(join(staging, 'browser', `main-${label.toUpperCase()}.js`), label);
  writeFileSync(join(staging, '3rdpartylicenses.txt'), `${label} licenses`);
}

const shell = (browser) => readFileSync(join(browser, 'index.html'), 'utf8');

describe('deployWebBuild', () => {
  it('builds into a staging folder and swaps the new build in', async () => {
    const { distDir, browser } = makeDesktop();
    let stagingSeen = '';
    await deployWebBuild({
      distDir,
      build: async (staging) => {
        stagingSeen = staging;
        assert.equal(dirname(staging), dirname(distDir));
        assert.notEqual(staging, distDir);
        assert.match(shell(browser), /old/);
        writeBuild(staging, 'new');
      },
    });
    assert.match(shell(browser), /new/);
    assert.deepEqual(readdirSync(browser).sort(), ['index.html', 'main-NEW.js']);
    assert.equal(readFileSync(join(distDir, '3rdpartylicenses.txt'), 'utf8'), 'new licenses');
    assert.equal(existsSync(stagingSeen), false);
    assert.deepEqual(readdirSync(dirname(distDir)), ['desktop']);
  });

  it('keeps private files out of the web app and the standalone client', async () => {
    const { distDir, browser } = makeDesktop();
    await assert.rejects(
      deployWebBuild({
        distDir,
        build: async (staging) => {
          writeBuild(staging, 'new');
          writeFileSync(join(staging, 'browser', '.env.local'), 'private');
        },
      }),
      /unsafe bundle/i,
    );
    assert.match(shell(browser), /old/);
    assert.deepEqual(readdirSync(dirname(distDir)), ['desktop']);
  });

  it('keeps the old build when the build fails', async () => {
    const { distDir, browser } = makeDesktop();
    await assert.rejects(
      deployWebBuild({
        distDir,
        build: async (staging) => {
          mkdirSync(join(staging, 'browser'));
          writeFileSync(join(staging, 'browser', 'main-HALF.js'), 'half');
          throw new Error('ng build failed (exit 1)');
        },
      }),
      /ng build failed/,
    );
    assert.match(shell(browser), /old/);
    assert.deepEqual(readdirSync(browser).sort(), ['index.html', 'main-OLD.js']);
    assert.equal(readFileSync(join(distDir, '3rdpartylicenses.txt'), 'utf8'), 'old licenses');
    assert.deepEqual(readdirSync(dirname(distDir)), ['desktop']);
  });

  it('keeps the old build when the build writes no app shell', async () => {
    const { distDir, browser } = makeDesktop();
    await assert.rejects(
      deployWebBuild({
        distDir,
        build: async (staging) => {
          mkdirSync(join(staging, 'browser'));
          writeFileSync(join(staging, 'browser', 'main-NEW.js'), 'new');
        },
      }),
      /no browser\/index\.html/,
    );
    assert.match(shell(browser), /old/);
  });

  it('puts a first build in place when there was none', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fauve-deploy-web-'));
    roots.push(root);
    const distDir = join(root, 'dist', 'desktop');
    await deployWebBuild({ distDir, build: async (staging) => writeBuild(staging, 'first') });
    assert.match(shell(join(distDir, 'browser')), /first/);
  });

  it('removes a staging folder left by a killed build, not one still building', async () => {
    const { distDir } = makeDesktop();
    const parent = dirname(distDir);
    const dead = join(parent, '.desktop-next-999999999-abc');
    const running = join(parent, `.desktop-next-${process.ppid}-def`);
    mkdirSync(dead);
    mkdirSync(running);
    await deployWebBuild({ distDir, build: async (staging) => writeBuild(staging, 'new') });
    assert.equal(existsSync(dead), false);
    assert.equal(existsSync(running), true);
  });
});

describe('deploy-web-build.mjs as the desktop build', () => {
  function run(desktop, mode) {
    const bin = join(desktop, 'bin');
    mkdirSync(bin, { recursive: true });
    const ng = join(bin, 'ng');
    writeFileSync(
      ng,
      `#!/bin/sh
[ "$1" = build ] || exit 9
[ "$2" = --output-path ] || exit 9
out="$3"
printf '%s\\n' "$@" > "${join(desktop, 'ng-args')}"
mkdir -p "$out/browser"
echo half > "$out/browser/main-HALF.js"
[ "${mode}" = fail ] && exit 1
echo '<html><head></head><body>new</body></html>' > "$out/browser/index.html"
[ "${mode}" = warn ] && printf '▲ [WARNING] bundle budget exceeded' >&2
[ "${mode}" = stdout ] && printf 'Warning: bad option'
echo licenses > "$out/3rdpartylicenses.txt"
exit 0
`,
    );
    chmodSync(ng, 0o755);
    return spawnSync(process.execPath, [scriptPath, '--configuration', 'production'], {
      cwd: desktop,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` },
    });
  }

  it('runs ng build into staging and swaps it in', () => {
    const { desktop, browser } = makeDesktop();
    const result = run(desktop, 'ok');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /web app in place/);
    assert.match(shell(browser), /new/);
    const args = readFileSync(join(desktop, 'ng-args'), 'utf8').trim().split('\n');
    assert.equal(args[0], 'build');
    assert.equal(args[1], '--output-path');
    assert.match(args[2], /[/\\]dist[/\\]\.desktop-next-\d+-/);
    assert.deepEqual(args.slice(3), ['--configuration', 'production']);
  });

  for (const mode of ['warn', 'stdout']) {
    it(`rejects a successful ng build with a warning (${mode}) before deployment`, () => {
      const { desktop, browser } = makeDesktop();
      const result = run(desktop, mode);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /warnings are treated as errors/);
      assert.match(result.stdout + result.stderr, /budget exceeded|bad option/);
      assert.match(shell(browser), /old/);
      assert.deepEqual(readdirSync(join(desktop, 'dist')), ['desktop']);
    });
  }

  it('exits 1 and leaves the old build in place when ng build fails', () => {
    const { desktop, browser } = makeDesktop();
    const result = run(desktop, 'fail');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ng build failed/);
    assert.match(shell(browser), /old/);
    assert.deepEqual(readdirSync(browser).sort(), ['index.html', 'main-OLD.js']);
    assert.deepEqual(readdirSync(join(desktop, 'dist')), ['desktop']);
  });
});
