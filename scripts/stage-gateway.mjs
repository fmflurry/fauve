#!/usr/bin/env node
/* global fetch */
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { stageBundle } from './bundle-safety.mjs';
import { binCommand } from './command.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function defaultTarget(platform = process.platform, arch = process.arch) {
  const os = { darwin: 'darwin', win32: 'win', linux: 'linux' }[platform];
  const cpu = { arm64: 'arm64', x64: 'x64' }[arch];
  if (os === undefined || cpu === undefined) {
    throw new Error(`No Node.js build for ${platform}-${arch}`);
  }
  return `${os}-${cpu}`;
}

export function nodeArchive(version, target) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Not a Node.js version: ${version}`);
  }
  if (!/^(darwin|win|linux)-(arm64|x64)$/.test(target)) {
    throw new Error(`Not a target: ${target}`);
  }
  const folder = `node-v${version}-${target}`;
  const file = target.startsWith('win-') ? `${folder}.zip` : `${folder}.tar.gz`;
  return { folder, file, url: `https://nodejs.org/dist/v${version}/${file}` };
}

export function expectedSha(shasums, file) {
  for (const line of shasums.split('\n')) {
    const [sha, name] = line.trim().split(/\s+/);
    if (name === file && /^[0-9a-f]{64}$/.test(sha ?? '')) {
      return sha;
    }
  }
  return null;
}

function parseArgs(argv) {
  const options = { skipBuild: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined) {
        throw new Error(`${arg} needs a value`);
      }
      index += 1;
      return next;
    };
    if (arg === '--target') options.target = value();
    else if (arg === '--node-version') options.nodeVersion = value();
    else if (arg === '--out') options.out = path.resolve(value());
    else if (arg === '--skip-build') options.skipBuild = true;
    else throw new Error(`Unknown option ${arg}`);
  }
  return options;
}

function run(command, args, options = {}) {
  process.stdout.write(`stage-gateway: ${command} ${args.join(' ')}\n`);
  const resolved = binCommand(command, args);
  execFileSync(resolved.command, resolved.args, {
    stdio: 'inherit',
    cwd: root,
    shell: resolved.shell,
    ...options,
  });
}

async function download(url, destination) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  writeFileSync(destination, bytes);
  return bytes;
}

async function fetchNode(version, target, out) {
  const { folder, file, url } = nodeArchive(version, target);
  const cache = path.join(
    process.env.FAUVE_NODE_CACHE ?? path.join(homedir(), '.cache'),
    'fauve-node',
  );
  mkdirSync(cache, { recursive: true });
  const archive = path.join(cache, file);
  const shasums = await (await fetch(`https://nodejs.org/dist/v${version}/SHASUMS256.txt`)).text();
  const expected = expectedSha(shasums, file);
  if (expected === null) {
    throw new Error(`SHASUMS256.txt of Node.js ${version} has no ${file}`);
  }
  const bytes = existsSync(archive) ? readFileSync(archive) : await download(url, archive);
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) {
    rmSync(archive, { force: true });
    throw new Error(`${file} does not match its SHASUMS256.txt entry`);
  }
  const unpacked = path.join(cache, `${folder}-unpacked`);
  rmSync(unpacked, { recursive: true, force: true });
  mkdirSync(unpacked, { recursive: true });
  run('tar', ['-xf', archive, '-C', unpacked]);
  const source = path.join(unpacked, folder);
  const node = path.join(out, 'node');
  if (target.startsWith('win-')) {
    mkdirSync(node, { recursive: true });
    cpSync(path.join(source, 'node.exe'), path.join(node, 'node.exe'));
    cpSync(path.join(source, 'npm.cmd'), path.join(node, 'npm.cmd'));
    cpSync(path.join(source, 'npx.cmd'), path.join(node, 'npx.cmd'));
    cpSync(path.join(source, 'node_modules', 'npm'), path.join(node, 'node_modules', 'npm'), {
      recursive: true,
    });
  } else {
    mkdirSync(path.join(node, 'bin'), { recursive: true });
    cpSync(path.join(source, 'bin', 'node'), path.join(node, 'bin', 'node'));
    cpSync(
      path.join(source, 'lib', 'node_modules', 'npm'),
      path.join(node, 'lib', 'node_modules', 'npm'),
      { recursive: true },
    );
    for (const [name, cli] of [
      ['npm', 'npm-cli.js'],
      ['npx', 'npx-cli.js'],
    ]) {
      const script = path.join(node, 'bin', name);
      writeFileSync(
        script,
        `#!/bin/sh\nhere="$(cd "$(dirname "$0")" && pwd)"\nexec "$here/node" "$here/../lib/node_modules/npm/bin/${cli}" "$@"\n`,
      );
      chmodSync(script, 0o755);
    }
    chmodSync(path.join(node, 'bin', 'node'), 0o755);
  }
  cpSync(path.join(source, 'LICENSE'), path.join(node, 'LICENSE'));
}

function cleanDeployment(folder) {
  let dropped = 0;
  for (const entry of readdirSync(folder)) {
    const full = path.join(folder, entry);
    const info = lstatSync(full);
    if (info.isSymbolicLink()) {
      rmSync(full, { force: true });
      dropped += 1;
    } else if (
      entry === '.env.example' ||
      // dotenv's README and SKILL contain example private keys.
      (path.basename(folder) === 'dotenv' &&
        (entry === 'skills' || /^readme.*\.md$/i.test(entry))) ||
      /\.test\.(js|d\.ts|js\.map)$/.test(entry)
    ) {
      rmSync(full, { recursive: true, force: true });
    } else if (info.isDirectory()) {
      dropped += cleanDeployment(full);
    }
  }
  return dropped;
}

function folderBytes(folder) {
  let total = 0;
  for (const entry of readdirSync(folder)) {
    const full = path.join(folder, entry);
    const info = lstatSync(full);
    total += info.isDirectory() ? folderBytes(full) : info.size;
  }
  return total;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const target = options.target ?? defaultTarget();
  const macCpu = target.startsWith('darwin-') ? target.slice('darwin-'.length) : null;
  const version = options.nodeVersion ?? process.versions.node;
  const out = options.out ?? path.join(root, 'apps', 'desktop', 'src-tauri', 'gateway-bundle');
  if (!options.skipBuild) {
    run('pnpm', ['--filter', '@fauve/gateway', 'build'], {
      env: macCpu ? { ...process.env, FAUVE_MAC_CPU: macCpu } : process.env,
    });
    run('pnpm', ['--filter', '@fauve/desktop', 'build']);
  }
  const web = path.join(root, 'apps', 'desktop', 'dist', 'desktop', 'browser');
  const gatewayDist = path.join(root, 'apps', 'gateway', 'dist');
  for (const needed of [path.join(web, 'index.html'), path.join(gatewayDist, 'index.js')]) {
    if (!existsSync(needed)) {
      throw new Error(`${path.relative(root, needed)} is missing: build first`);
    }
  }
  await stageBundle(out, async (stage) => {
    await populateGateway(stage, { web, gatewayDist, version, target, macCpu });
  });
  process.stdout.write(
    `stage-gateway: ${target}, Node ${version} in ${path.relative(root, out)}\n`,
  );
}

async function populateGateway(out, { web, gatewayDist, version, target, macCpu }) {
  const app = path.join(out, 'app');
  run('pnpm', [
    '--config.node-linker=hoisted',
    '--config.inject-workspace-packages=true',
    '--config.allow-unused-patches=true',
    '--filter',
    '@fauve/gateway',
    'deploy',
    ...(macCpu ? [`--cpu=${macCpu}`] : []),
    '--prod',
    app,
  ]);
  const dropped = cleanDeployment(app);
  if (!existsSync(path.join(app, 'dist', 'index.js'))) throw new Error('Missing deployed gateway');
  cpSync(web, path.join(out, 'web'), { recursive: true });
  await fetchNode(version, target, out);
  const npmDir = target.startsWith('win-') ? 'node' : 'node/lib';
  rmSync(path.join(out, npmDir, 'node_modules', 'npm', '.npmrc'), { force: true });
  const manifest = {
    target,
    node: version,
    gateway: JSON.parse(readFileSync(path.join(root, 'apps', 'gateway', 'package.json'), 'utf8'))
      .version,
    build: JSON.parse(readFileSync(path.join(gatewayDist, 'build-info.json'), 'utf8')),
    droppedSymlinks: dropped,
    bytes: folderBytes(out),
  };
  writeFileSync(path.join(out, 'bundle.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`stage-gateway: ${error instanceof Error ? error.message : error}\n`);
    process.exit(1);
  });
}
