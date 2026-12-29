import { Buffer } from 'node:buffer';
import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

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
export function makeFeed(tag, directory, privateKey) {
  const sums = files
    .map((name) => {
      const bytes = readFileSync(join(directory, name));
      if (!bytes.length) throw new Error(`Empty client asset ${name}`);
      return createHash('sha256').update(bytes).digest('hex') + '  ' + name + '\n';
    })
    .join('');
  const payload = tag + '\n' + sums;
  return sign(null, Buffer.from(payload), privateKey).toString('base64') + '\n' + payload;
}

export function verifyFeed(feed, key = publicKey) {
  const [signature, tag, ...lines] = feed.split('\n');
  const payload = feed.slice(signature.length + 1);
  if (!verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))) {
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
    const { tag, sums } = verifyFeed(readFileSync(join(directory, 'client-update.txt'), 'utf8'));
    if (sums !== readFileSync(join(directory, 'SHA256SUMS'), 'utf8'))
      throw new Error('Checksum mismatch');
    process.stdout.write(tag + '\n');
  } else {
    throw new Error('Expected sign or verify and a release directory');
  }
}
