import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentConfig, needsRelease, releaseFiles } from './publish-macos.mjs';

test('only a newer stable master version starts a publication', () => {
  assert.equal(needsRelease('0.191.0', 'v0.190.2'), true);
  assert.equal(needsRelease('0.9.10', 'v0.9.9'), true);
  assert.equal(needsRelease('0.9.10', 'v0.9.10'), false);
  assert.equal(needsRelease('0.9.10', 'v0.10.0'), false);
  assert.throws(() => needsRelease('0.9.10-beta.1', 'v0.9.9'));
  assert.throws(() => needsRelease('0.9.10', 'no tag'));
});

test('the public release includes the manifest and both legacy client downloads', () => {
  const files = releaseFiles('0.191.0');
  assert.equal(files.length, 8);
  assert.ok(files.includes('latest.json'));
  for (const arch of ['aarch64', 'x86_64']) {
    assert.ok(files.includes(`Fauve-${arch}.app.tar.gz`));
    assert.ok(files.includes(`Fauve-${arch}.app.tar.gz.sig`));
  }
  assert.ok(files.includes('Fauve_0.191.0_x64.dmg'));
  assert.ok(files.includes('Fauve_0.191.0_aarch64.dmg'));
});

test('the publisher runs outside the developer checkout without credentials in its config', () => {
  const agent = agentConfig('/Users/Test User', '/usr/local/bin/node', '/usr/bin', {
    GH_CONFIG_DIR: '/Users/Test User/publisher/gh',
    GH_TOKEN: 'ignored',
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'ignored',
  });
  assert.equal(agent.StartInterval, 900);
  assert.equal(
    agent.ProgramArguments[1],
    '/Users/Test User/Library/Application Support/Fauve Publisher/publish-macos.mjs',
  );
  assert.equal(agent.ProgramArguments[2], '--publish');
  assert.deepEqual(Object.keys(agent.EnvironmentVariables), [
    'PATH',
    'GH_PROMPT_DISABLED',
    'GIT_TERMINAL_PROMPT',
    'GH_CONFIG_DIR',
  ]);
});

test(
  'publishes the pinned commit only after successful checks and a second version check',
  { skip: process.platform === 'win32' },
  (t) => {
    const script = fileURLToPath(new URL('./publish-macos.mjs', import.meta.url));
    for (const scenario of ['failed', 'superseded', 'success']) {
      const home = mkdtempSync(join(tmpdir(), 'fauve-publisher-test-'));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      const stub = (name, body) =>
        writeFileSync(join(home, name), '#!/bin/sh\nset -eu\n' + body, { mode: 0o700 });
      stub(
        'gh',
        `case "$1 $2" in
      "api repos/examples/fauve/commits/master") echo abc123 ;;
      "api repos/examples/fauve/contents/"*)
        if [ -f "$HOME/built" ] && [ "$SCENARIO" = superseded ]; then
          echo '{"version":"0.192.0"}'
        else
          echo '{"version":"0.191.0"}'
        fi ;;
      "api repos/examples/fauve/releases/latest") echo v0.190.0 ;;
      "repo clone")
        mkdir -p "$4/scripts"
        echo 'console.log("0.191.0")' > "$4/scripts/version.mjs"
        ;;
      "release create") echo "$*" > "$HOME/published" ;;
      *) exit 99 ;;
    esac`,
      );
      stub('git', 'exit 0');
      stub('pnpm', 'exit 0');
      stub('cargo', 'test "$SCENARIO" != failed');
      stub(
        'bash',
        `mkdir "$2"
      for file in ${releaseFiles('0.191.0').join(' ')}; do echo built > "$2/$file"; done
      echo '{"version":"0.191.0"}' > "$2/latest.json"
      touch "$HOME/built"`,
      );
      const result = spawnSync(process.execPath, [script, '--publish'], {
        env: {
          HOME: home,
          PATH: home + ':/usr/bin:/bin',
          SCENARIO: scenario,
          FAUVE_RELEASE_REPO: 'examples/fauve',
          TAURI_SIGNING_PRIVATE_KEY: join(home, 'git'),
        },
        encoding: 'utf8',
      });
      assert.equal(result.status === 0, scenario !== 'failed', result.stderr);
      assert.equal(existsSync(join(home, 'built')), scenario !== 'failed');
      assert.equal(existsSync(join(home, 'published')), scenario === 'success');
      if (scenario === 'success') {
        assert.ok(
          readFileSync(join(home, 'published'), 'utf8').includes(
            'https://github.com/examples/fauve/blob/abc123/CHANGELOG.md',
          ),
        );
        assert.match(
          readFileSync(join(home, 'published'), 'utf8'),
          /create v0\.191\.0 .*--target abc123 .*latest\.json/,
        );
      }
    }
  },
);
