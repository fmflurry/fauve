import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';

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
      };
      const run = (...flags) =>
        spawnSync(shell, [...args, ...flags], { cwd: home, env, input, encoding: 'utf8' });
      return { home, dir, env, run };
    }

    it('defaults to the public repository and leaves no files on dry run', (t) => {
      const { dir, run } = setup(t);
      const result = run('--dry-run');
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
      const result = run();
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
      const second = run();
      assert.equal(second.status, 0, second.stderr);
      assert.match(second.stdout, /kept local edit/);
    });
  });
}
