import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { angularCliBin, binCommand, ngCommand, quoteWindowsArg } from './command.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makePackage(bin) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'fauve-command-'));
  roots.push(root);
  const cli = join(root, 'node_modules', '@angular', 'cli');
  mkdirSync(join(cli, 'bin'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{"name":"app"}');
  writeFileSync(join(cli, 'package.json'), JSON.stringify({ name: '@angular/cli', bin }));
  writeFileSync(join(cli, 'bin', 'ng.js'), '');
  return { root, cli };
}

const buildArgs = ['build', '--output-path', 'C:\\Users\\Jean Dupont\\dist\\.desktop-next-1'];

describe('ngCommand', () => {
  for (const platform of ['darwin', 'linux']) {
    it(`runs ng from the PATH with no shell on ${platform}`, () => {
      assert.deepEqual(ngCommand(buildArgs, { platform, cwd: '/nowhere' }), {
        command: 'ng',
        args: buildArgs,
        shell: false,
      });
    });
  }

  it("runs the Angular CLI's script with this Node and no shell on win32", () => {
    const { root, cli } = makePackage({ ng: 'bin/ng.js' });
    const node = 'C:\\Program Files\\nodejs\\node.exe';
    assert.deepEqual(ngCommand(buildArgs, { platform: 'win32', cwd: root, node }), {
      command: node,
      args: [join(cli, 'bin', 'ng.js'), ...buildArgs],
      shell: false,
    });
  });

  it('defaults to the Node running the script', () => {
    const { root } = makePackage({ ng: 'bin/ng.js' });
    assert.equal(ngCommand([], { platform: 'win32', cwd: root }).command, process.execPath);
  });

  it('finds the real @angular/cli from apps/desktop', () => {
    const bin = angularCliBin(join(repo, 'apps', 'desktop'));
    assert.match(bin, /@angular[\\/]cli[\\/]bin[\\/]ng\.js$/);
  });

  it('accepts a bin given as a single string', () => {
    const { root, cli } = makePackage('bin/ng.js');
    assert.equal(angularCliBin(root), join(cli, 'bin', 'ng.js'));
  });

  it('throws when @angular/cli names no ng bin', () => {
    const { root } = makePackage({ other: 'bin/other.js' });
    assert.throws(() => ngCommand([], { platform: 'win32', cwd: root }), /names no ng bin/);
  });

  it('throws when @angular/cli is not installed', () => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'fauve-command-'));
    roots.push(root);
    assert.throws(() => ngCommand([], { platform: 'win32', cwd: root }), /@angular\/cli/);
  });
});

describe('binCommand', () => {
  const args = ['--filter', '@fauve/gateway', 'deploy', '--prod', 'C:\\a b\\app'];

  for (const platform of ['darwin', 'linux']) {
    it(`runs the tool with no shell and untouched arguments on ${platform}`, () => {
      assert.deepEqual(binCommand('pnpm', args, { platform }), {
        command: 'pnpm',
        args,
        shell: false,
      });
    });
  }

  it('goes through cmd.exe with each argument quoted on win32', () => {
    assert.deepEqual(binCommand('pnpm', args, { platform: 'win32' }), {
      command: 'pnpm',
      args: ['--filter', '@fauve/gateway', 'deploy', '--prod', '"C:\\a b\\app"'],
      shell: true,
    });
  });
});

describe('quoteWindowsArg', () => {
  it('leaves plain arguments alone', () => {
    for (const arg of ['build', '--config.node-linker=hoisted', '@fauve/desktop', 'D:\\a\\x.zip']) {
      assert.equal(quoteWindowsArg(arg), arg);
    }
  });

  it('quotes spaces and cmd.exe metacharacters, doubling quotes', () => {
    assert.equal(quoteWindowsArg('a b'), '"a b"');
    assert.equal(quoteWindowsArg('a&b'), '"a&b"');
    assert.equal(quoteWindowsArg('a|b>c'), '"a|b>c"');
    assert.equal(quoteWindowsArg('say "hi"'), '"say ""hi"""');
    assert.equal(quoteWindowsArg(''), '""');
  });
});
