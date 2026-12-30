import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { URL } from 'node:url';
import { makeFeed, promote, verifyFeed } from './client-feed.mjs';

test('the client release gate signs all three artifacts with the stable tag', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fauve-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const sign = (tag) => makeFeed(tag, dir, privateKey);
  const tag = 'client-v0.236.10';
  writeFileSync(join(dir, 'Fauve-Client-windows-x64.exe'), 'windows');
  writeFileSync(join(dir, 'Fauve-Client-macos-universal.zip'), 'mac');
  assert.throws(() => sign(tag), /ENOENT/);
  const linux = join(dir, 'Fauve-Client-linux-x64.AppImage');
  writeFileSync(linux, '');
  assert.throws(() => sign(tag), /Empty/);
  truncateSync(linux, 256 * 1024 * 1024 + 1);
  assert.throws(() => sign(tag), /too large/);
  writeFileSync(linux, 'linux');
  const feed = sign(tag);
  assert.equal(verifyFeed(feed, publicKey).tag, tag);
  assert.throws(() => verifyFeed(feed), /signature/);
  assert.throws(() => verifyFeed(' ' + feed, publicKey), /signature/);
  assert.throws(() => verifyFeed(feed.replace(tag, 'client-v4.0.0'), publicKey), /signature/);
  assert.throws(() => verifyFeed(feed.replace('windows', 'linux'), publicKey), /signature/);
  for (const invalid of ['v0.236.10', tag + '-beta', tag + '/extra']) {
    assert.throws(() => verifyFeed(sign(invalid), publicKey), /stable/);
  }
});

test('both installers and the signed in-app channel promote the same client', () => {
  const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
  const { tag } = verifyFeed(read('client-update.txt'));
  for (const script of ['install.sh', 'install.ps1']) {
    const releases = read(script).match(
      /https:\/\/github\.com\/fmflurry\/fauve\/releases\/download\/client-v[^\s'"]+/g,
    );
    assert.deepEqual(
      releases,
      ['https://github.com/fmflurry/fauve/releases/download/' + tag],
      script,
    );
  }
});

test('promotion checks the published bytes and advances the three files monotonically', (t) => {
  const scripts = mkdtempSync(join(tmpdir(), 'fauve-scripts-'));
  const dir = mkdtempSync(join(tmpdir(), 'fauve-assets-'));
  for (const path of [scripts, dir]) t.after(() => rmSync(path, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const linux = join(dir, 'Fauve-Client-linux-x64.AppImage');
  writeFileSync(linux, 'linux');
  writeFileSync(join(dir, 'Fauve-Client-windows-x64.exe'), 'windows');
  writeFileSync(join(dir, 'Fauve-Client-macos-universal.zip'), 'mac');
  const previous = 'client-v0.236.9';
  const next = 'client-v0.236.10';
  const feed = join(scripts, 'client-update.txt');
  const url = 'https://github.com/fmflurry/fauve/releases/download/';
  const installers = ['install.sh', 'install.ps1'].map((name) => join(scripts, name));
  const initial = makeFeed(previous, dir, privateKey);
  writeFileSync(feed, initial);
  for (const file of installers) writeFileSync(file, url + previous);
  const publish = (tag) => {
    const candidate = makeFeed(tag, dir, privateKey);
    writeFileSync(join(dir, 'client-update.txt'), candidate);
    writeFileSync(join(dir, 'SHA256SUMS'), verifyFeed(candidate, publicKey).sums);
    return candidate;
  };
  const advance = (tag = next) => promote(dir, scripts, tag, '0.236.10', publicKey);
  const check = (tag, expected) => {
    assert.equal(readFileSync(feed, 'utf8'), expected);
    for (const file of installers) assert.equal(readFileSync(file, 'utf8'), url + tag);
  };

  publish('client-v0.237.0');
  assert.throws(() => advance('client-v0.237.0'), /ahead/);
  const candidate = publish(next);
  assert.throws(() => advance(previous), /Signed tag/);
  rmSync(linux);
  assert.throws(() => advance(), /ENOENT/);
  writeFileSync(linux, 'changed');
  assert.throws(() => advance(), /Checksum mismatch/);
  writeFileSync(linux, 'linux');
  writeFileSync(join(dir, 'SHA256SUMS'), 'changed');
  assert.throws(() => advance(), /Checksum mismatch/);
  check(previous, initial);

  publish(next);
  writeFileSync(installers[1], url + next);
  assert.throws(() => advance(), /Unexpected release URL/);
  assert.equal(readFileSync(installers[0], 'utf8'), url + previous);
  assert.equal(readFileSync(feed, 'utf8'), initial);
  writeFileSync(installers[1], url + previous);
  advance();
  check(next, candidate);
  advance();
  publish(previous);
  advance(previous);
  check(next, candidate);

  writeFileSync(linux, 'rebuilt');
  publish(next);
  assert.throws(() => advance(), /Cannot replace/);
  check(next, candidate);
});
