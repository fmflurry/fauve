import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { URL } from 'node:url';
import { makeFeed, verifyFeed } from './client-feed.mjs';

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
  writeFileSync(linux, 'linux');
  const feed = sign(tag);
  assert.equal(verifyFeed(feed, publicKey).tag, tag);
  assert.throws(() => verifyFeed(feed), /signature/);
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
