import { Buffer } from 'node:buffer';
import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { compareVersions, currentVersion } from './version.mjs';

const files = [
  'Fauve-Client-windows-x64.exe',
  'Fauve-Client-macos-universal.zip',
  'Fauve-Client-linux-x64.AppImage',
];

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const publicKey = createPublicKey({
  format: 'jwk',
  key: {
    kty: 'OKP',
    crv: 'Ed25519',
    x: Buffer.from(read('../apps/desktop/src-tauri/client-update.pub').trim(), 'base64').toString(
      'base64url',
    ),
  },
});

// Sign the exact bytes that the Rust consumer reads. Version, platform and
// checksum are bound together. No URLs or commands are taken from the feed.
function checksums(directory) {
  return files
    .map((name) => {
      const path = join(directory, name);
      const { size } = statSync(path);
      if (!size) throw new Error(`Empty client asset ${name}`);
      // Match the download limit in the installed desktop client.
      if (size > 256 * 1024 * 1024) throw new Error(`Client asset too large: ${name}`);
      const bytes = readFileSync(path);
      return createHash('sha256').update(bytes).digest('hex') + '  ' + name + '\n';
    })
    .join('');
}

export function makeFeed(tag, directory, privateKey) {
  const sums = checksums(directory);
  const payload = tag + '\n' + sums;
  return sign(null, Buffer.from(payload), privateKey).toString('base64') + '\n' + payload;
}

export function verifyFeed(feed, key = publicKey) {
  const [signature, tag, ...lines] = feed.split('\n');
  const payload = feed.slice(signature.length + 1);
  const bytes = Buffer.from(signature, 'base64');
  // Node's Base64 decoder tolerates characters rejected by the installed Rust client.
  if (bytes.toString('base64') !== signature || !verify(null, Buffer.from(payload), key, bytes)) {
    throw new Error('Invalid client update signature');
  }
  if (!/^client-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) {
    throw new Error('Expected a stable client release');
  }
  if (
    lines.pop() !== '' ||
    lines.length !== files.length ||
    files.some((file, i) => !/^[a-f0-9]{64} {2}/.test(lines[i]) || lines[i].slice(66) !== file)
  ) {
    throw new Error('Invalid client checksums');
  }
  return { tag, sums: lines.join('\n') + '\n' };
}

function readRelease(directory, key) {
  const feed = readFileSync(join(directory, 'client-update.txt'), 'utf8');
  const { tag, sums } = verifyFeed(feed, key);
  if (
    sums !== readFileSync(join(directory, 'SHA256SUMS'), 'utf8') ||
    sums !== checksums(directory)
  ) {
    throw new Error('Checksum mismatch');
  }
  return { tag, feed };
}

export function promote(directory, scripts, expectedTag, projectVersion, key = publicKey) {
  const { tag, feed } = readRelease(directory, key);
  if (tag !== expectedTag) throw new Error('Signed tag does not match the release');
  const version = tag.slice('client-v'.length);
  if (compareVersions(version, projectVersion) > 0) throw new Error('Release ahead of master');

  const path = join(scripts, 'client-update.txt');
  const current = readFileSync(path, 'utf8');
  const previous = verifyFeed(current, key).tag;
  if (compareVersions(version, previous.slice('client-v'.length)) < 0) return;
  if (tag === previous && current !== feed) throw new Error('Cannot replace a published version');

  const prefix = 'https://github.com/fmflurry/fauve/releases/download/';
  const installers = ['install.sh', 'install.ps1'].map((name) => {
    const file = join(scripts, name);
    const source = readFileSync(file, 'utf8');
    const urls = source.match(
      /https:\/\/github\.com\/fmflurry\/fauve\/releases\/download\/client-v[^\s'"]+/g,
    );
    if (urls?.length !== 1 || urls[0] !== prefix + previous) {
      throw new Error('Unexpected release URL in ' + name);
    }
    return [file, source.replace(prefix + previous, prefix + tag)];
  });
  for (const [file, source] of installers) writeFileSync(file, source);
  writeFileSync(path, feed);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , mode, directory] = process.argv;
  if (mode === 'sign') {
    const feed = makeFeed(
      process.env.GITHUB_REF_NAME,
      directory,
      process.env.FAUVE_CLIENT_SIGNING_KEY,
    );
    const { sums } = verifyFeed(feed);
    writeFileSync(join(directory, 'SHA256SUMS'), sums);
    writeFileSync(join(directory, 'client-update.txt'), feed);
  } else if (mode === 'verify') {
    process.stdout.write(readRelease(directory, publicKey).tag + '\n');
  } else if (mode === 'promote') {
    const scripts = fileURLToPath(new URL('.', import.meta.url));
    promote(
      directory,
      scripts,
      process.env.GITHUB_REF_NAME,
      currentVersion(resolve(scripts, '..')),
    );
  } else {
    throw new Error('Expected sign, verify or promote and a release directory');
  }
}
