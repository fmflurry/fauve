#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const gatewayRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(gatewayRoot, 'dist', 'build-info.json');

function headSha() {
  try {
    const sha = execFileSync('git', ['-C', gatewayRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

const info = { sha: headSha(), builtAt: new Date().toISOString() };
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(info)}\n`);
process.stdout.write(`build-info: sha=${info.sha ?? 'none'}\n`);
