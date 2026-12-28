import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultTarget, expectedSha, nodeArchive } from './stage-gateway.mjs';

test('the target follows the machine that stages', () => {
  assert.equal(defaultTarget('darwin', 'arm64'), 'darwin-arm64');
  assert.equal(defaultTarget('darwin', 'x64'), 'darwin-x64');
  assert.equal(defaultTarget('win32', 'x64'), 'win-x64');
  assert.equal(defaultTarget('linux', 'x64'), 'linux-x64');
  assert.throws(() => defaultTarget('sunos', 'x64'));
});

test('the archive is the official one for the target', () => {
  assert.deepEqual(nodeArchive('22.23.5', 'darwin-arm64'), {
    folder: 'node-v22.23.5-darwin-arm64',
    file: 'node-v22.23.5-darwin-arm64.tar.gz',
    url: 'https://nodejs.org/dist/v22.23.5/node-v22.23.5-darwin-arm64.tar.gz',
  });
  assert.equal(nodeArchive('22.23.5', 'win-x64').file, 'node-v22.23.5-win-x64.zip');
  assert.throws(() => nodeArchive('22', 'darwin-arm64'));
  assert.throws(() => nodeArchive('22.23.5', '../x'));
});

test('the checksum is read for that file only', () => {
  const sums = [
    `${'a'.repeat(64)}  node-v22.23.5-darwin-arm64.tar.gz`,
    `${'b'.repeat(64)}  node-v22.23.5-darwin-arm64.tar.xz`,
  ].join('\n');
  assert.equal(expectedSha(sums, 'node-v22.23.5-darwin-arm64.tar.gz'), 'a'.repeat(64));
  assert.equal(expectedSha(sums, 'node-v22.23.5-win-x64.zip'), null);
});
