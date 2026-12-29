import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { assertSafeBundle, stageBundle } from './bundle-safety.mjs';

function scratch(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'fauve-package-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('pnpm deploy only takes build output from both local packages', () => {
  for (const dir of ['apps/gateway', 'packages/shared']) {
    const pkg = JSON.parse(
      readFileSync(new URL('../' + dir + '/package.json', import.meta.url), 'utf8'),
    );
    assert.deepEqual(pkg.files, ['dist']);
  }
});

test('rejects private files at every depth, including database sidecars and backups', (t) => {
  const root = scratch(t);
  const nested = path.join(root, 'app', 'dist', 'subdir');
  mkdirSync(nested, { recursive: true });
  for (const name of [
    '.env',
    '.env.local',
    '.envrc',
    '.env.production.backup',
    'voice.api-key',
    'prod.env',
    'prod.env.backup',
    'fauve.sqlite',
    'fauve.sqlite-wal',
    'fauve.sqlite-shm',
    'fauve.sqlite-journal',
    'db.sqlite3.bak',
    'session.DB',
    'cache.db-wal',
    'fauve.sqlite.stt-key',
    'other.stt-key',
    'signing.key',
    'key.pem',
    'archive.p12',
    'client.p8',
    'identity.pfx',
    'id_ed25519',
    'credentials.json',
    '.npmrc',
  ]) {
    const file = path.join(nested, name);
    writeFileSync(file, 'test');
    assert.throws(() => assertSafeBundle(root), /unsafe bundle/i, name);
    rmSync(file);
  }
  writeFileSync(path.join(nested, 'process.env.js'), 'export default process.env;');
  writeFileSync(path.join(nested, 'key-settings.js'), 'const db = "fauve.sqlite";');
  assert.doesNotThrow(() => assertSafeBundle(root));
});

test('rejects renamed databases, private key data and embedded environment secrets without printing them', (t) => {
  const root = scratch(t);
  const value = 'synthetic-' + 'canary'.repeat(5);
  for (const body of [
    'SQLite format 3\0ignored',
    'VOXTRAL_API_KEY=' + 'example'.repeat(5),
    ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' ') + '\n' + 'x'.repeat(64),
    'const injected="' + value + '";',
  ]) {
    writeFileSync(path.join(root, 'main.js'), body);
    assert.throws(
      () => assertSafeBundle(root, { MISTRAL_API_KEY: value }),
      (e) => /unsafe bundle/i.test(e.message) && !e.message.includes(value),
    );
  }
});

test('refuses symlinks to files outside the package', (t) => {
  const root = scratch(t);
  const dist = path.join(root, 'dist');
  mkdirSync(dist);
  symlinkSync(root, path.join(dist, 'link'), 'junction');
  assert.throws(() => assertSafeBundle(dist), /unsafe bundle/i);
});

test('only exposes a completed, checked gateway bundle and removes failed staging files', async (t) => {
  const root = scratch(t);
  const out = path.join(root, 'gateway-bundle');
  await assert.rejects(
    stageBundle(out, async (stage) => {
      assert.equal(existsSync(out), false);
      writeFileSync(path.join(stage, '.env'), 'private');
    }),
    /unsafe bundle/i,
  );
  assert.equal(existsSync(out), false);
  assert.deepEqual(readdirSync(root), []);
  await stageBundle(out, async (stage) => writeFileSync(path.join(stage, 'bundle.json'), '{}'));
  assert.equal(readFileSync(path.join(out, 'bundle.json'), 'utf8'), '{}');
});

test('blocks embedded credentials in the standalone worker without requiring a source .env file', (t) => {
  const root = scratch(t);
  const worker = path.join(root, 'coder-client.cjs');
  writeFileSync(worker, 'let config = { apiKey: "' + 'example'.repeat(5) + '" };');
  assert.throws(() => assertSafeBundle(worker, {}), /unsafe bundle/i);
  writeFileSync(worker, 'let config = { apiKey: process.env.MISTRAL_API_KEY };');
  assert.doesNotThrow(() => assertSafeBundle(worker, {}));
});

test('Tauri rechecks a previously staged gateway before bundling', (t) => {
  const root = scratch(t);
  const config = JSON.parse(
    readFileSync(
      new URL('../apps/desktop/src-tauri/tauri.bundle.conf.json', import.meta.url),
      'utf8',
    ),
  );
  const [node, script, ...inputs] = config.build.beforeBundleCommand.split(' ');
  assert.equal(node, 'node');
  const safety = fileURLToPath(new URL('../apps/desktop/' + script, import.meta.url));
  const check = () =>
    spawnSync(process.execPath, [safety, ...inputs], { cwd: root, encoding: 'utf8' });
  const gateway = path.join(root, 'src-tauri', 'gateway-bundle');
  mkdirSync(gateway, { recursive: true });
  mkdirSync(path.join(root, 'dist', 'desktop', 'browser'), { recursive: true });
  assert.equal(check().status, 0);
  writeFileSync(path.join(gateway, 'stale.sqlite.stt-key'), 'test');
  const blocked = check();
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /unsafe bundle/i);
});
