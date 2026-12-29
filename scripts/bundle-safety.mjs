import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const privateName =
  /(?:^\.env(?:rc)?|\.env(?!\.[cm]?[jt]sx?(?:\.map)?$)|\.(?:sqlite\d*|db\d*|sql|(?:stt|api|private)-key|key|pem|p8|p12|pfx|jks|keystore|mobileprovision|npmrc|netrc)|^id_(?:rsa|dsa|ecdsa|ed25519)|^credentials\.json)(?:$|[.~-])/i;
const privateKey = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----\s+[A-Za-z0-9+/]{20}/;

const envAssignment =
  /^\s*(?:export\s+)?(?:[A-Z0-9]+_)*(?:API_KEY|PRIVATE_KEY|TOKEN|SECRET|PASSWORD)\s*=\s*[a-zA-Z0-9_+./=-]{12,}\s*$/m;
const literalKey = /\b(?:[a-z0-9]+_)*api[_-]?key["'`]?\s*[:=]\s*["'`][a-z0-9_+./=-]{16,}["'`]/i;

export function assertSafeBundle(root, env = process.env) {
  const secrets = Object.entries(env)
    .filter(
      ([name, value]) =>
        /(?:^|_)(?:API_KEY|PRIVATE_KEY|TOKEN|SECRET|PASSWORD)$/i.test(name) && value?.length >= 12,
    )
    .map(([, value]) => value);

  function check(file) {
    const relative = path.relative(root, file) || path.basename(file);
    const info = lstatSync(file);
    if (secrets.some((value) => relative.includes(value))) throw new Error('Unsafe bundle path');
    if (privateName.test(path.basename(file)) || (!info.isFile() && !info.isDirectory())) {
      throw new Error('Unsafe bundle entry: ' + relative);
    }
    if (info.isDirectory()) {
      for (const name of readdirSync(file)) check(path.join(file, name));
      return;
    }
    const data = readFileSync(file);
    const text = data.subarray(0, 2048).includes(0) ? '' : data.toString('latin1');
    if (
      data.toString('latin1', 0, 16) === 'SQLite format 3\0' ||
      (data.includes('PRIVATE KEY-----') && privateKey.test(data.toString('latin1'))) ||
      literalKey.test(text) ||
      envAssignment.test(text) ||
      secrets.some((value) => data.includes(value))
    ) {
      throw new Error('Unsafe bundle contents: ' + relative);
    }
  }
  check(root);
}

// Tauri bundles the entire resource directory, even after an interrupted deployment.
export async function stageBundle(out, populate) {
  mkdirSync(path.dirname(out), { recursive: true });
  const stage = mkdtempSync(out + '-staging-');
  try {
    await populate(stage);
    assertSafeBundle(stage);
    rmSync(out, { force: true, recursive: true });
    renameSync(stage, out);
  } finally {
    rmSync(stage, { force: true, recursive: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const root of process.argv.slice(2)) assertSafeBundle(path.resolve(root));
}
