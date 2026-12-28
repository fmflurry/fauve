#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parseVersion(version) {
  const match = versionPattern.exec(version);
  if (!match) {
    throw new Error(`"${version}" is not a version like 0.2.0`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) {
      return a[index] < b[index] ? -1 : 1;
    }
  }
  return 0;
}

export function ruleForTitle(title) {
  const match = /^([a-z]+)(?:\(([^)]*)\))?!?: /.exec(title);
  if (!match) {
    return 'none';
  }
  const [, type, scope] = match;
  if (type === 'feat') {
    return 'minor';
  }
  if (type === 'fix' || type === 'perf') {
    return 'patch';
  }
  return type === 'chore' && scope === 'release' ? 'release' : 'none';
}

export function nextVersion(version, bump) {
  const [major, minor, patch] = parseVersion(version);
  if (bump === 'minor') {
    return `${major}.${minor + 1}.0`;
  }
  if (bump === 'patch') {
    return `${major}.${minor}.${patch + 1}`;
  }
  throw new Error(`"${bump}" is not a bump: use minor or patch`);
}

export function checkBump({ base, head, title }) {
  const rule = ruleForTitle(title);
  if (rule === 'release') {
    return compareVersions(head, base) < 0
      ? `"${title}" sets the version to ${head}, which is lower than ${base}.`
      : null;
  }
  if (rule === 'none') {
    return head === base
      ? null
      : `"${title}" is neither a feature nor a fix, so the version stays ${base}, but it is ${head}. Only feat, fix, perf, and chore(release) change it. Run: pnpm version:set ${base}`;
  }
  const expected = nextVersion(base, rule);
  if (head === expected) {
    return null;
  }
  const kind = rule === 'minor' ? 'a feature' : 'a fix';
  return `"${title}" is ${kind}, so the version goes from ${base} to ${expected}, but it is ${head}. Run: pnpm version:bump ${rule}`;
}

function patterns(path, list) {
  return {
    path,
    read(text) {
      return list.map((pattern) => pattern.exec(text)?.[2] ?? null);
    },
    write(text, version) {
      return list.reduce(
        (next, pattern) =>
          next.replace(pattern, (_all, before, _old, after) => `${before}${version}${after}`),
        text,
      );
    },
  };
}

function json(path, pick) {
  const first = /("version": ")([^"]*)(")/;
  return {
    path,
    read(text) {
      return [pick(JSON.parse(text)) ?? null];
    },
    write(text, version) {
      return patterns(path, [first]).write(text, version);
    },
  };
}

const cargoPackage = /(^\[package\]\n(?:(?!\[).*\n)*?version = ")([^"]*)(")/m;
const lockEntry = (name) =>
  new RegExp(`(\\[\\[package\\]\\]\\nname = "${name}"\\nversion = ")([^"]*)(")`);

export const versionFiles = [
  json('package.json', (manifest) => manifest.version),
  json('packages/shared/package.json', (manifest) => manifest.version),
  json('apps/gateway/package.json', (manifest) => manifest.version),
  json('apps/cli/package.json', (manifest) => manifest.version),
  json('apps/desktop/package.json', (manifest) => manifest.version),
  json('apps/mobile/package.json', (manifest) => manifest.version),
  json('apps/browser-extension/package.json', (manifest) => manifest.version),
  json('apps/mobile/app.json', (manifest) => manifest.expo?.version),
  json('apps/desktop/src-tauri/tauri.conf.json', (manifest) => manifest.version),
  patterns('packages/shared/src/version.ts', [/(export const fauveVersion = ')([^']*)(';)/]),
  patterns('apps/desktop/src-tauri/Cargo.toml', [cargoPackage]),
  patterns('apps/desktop/src-tauri/Cargo.lock', [
    lockEntry('fauve-desktop'),
    lockEntry('fauve-supervisor'),
  ]),
  patterns('crates/supervisor/Cargo.toml', [cargoPackage]),
  patterns('crates/supervisor/Cargo.lock', [lockEntry('fauve-supervisor')]),
];

function versionsIn(file, text) {
  const found = file.read(text);
  if (found.includes(null)) {
    throw new Error(`${file.path} has no version where one is expected`);
  }
  return found;
}

export function readVersions(root) {
  return versionFiles.map((file) => {
    const found = versionsIn(file, readFileSync(join(root, file.path), 'utf8'));
    const distinct = [...new Set(found)];
    if (distinct.length !== 1) {
      throw new Error(`${file.path} carries several versions: ${distinct.join(', ')}`);
    }
    return { path: file.path, version: distinct[0] };
  });
}

export function currentVersion(root) {
  const versions = readVersions(root);
  const expected = versions[0].version;
  const drifted = versions.filter((entry) => entry.version !== expected);
  if (drifted.length > 0) {
    const lines = drifted.map((entry) => `  ${entry.path}: ${entry.version}`).join('\n');
    throw new Error(
      `package.json says ${expected}, but these files differ:\n${lines}\nRun: pnpm version:set ${expected}`,
    );
  }
  parseVersion(expected);
  return expected;
}

export function writeVersion(root, version) {
  parseVersion(version);
  const next = versionFiles.map((file) => {
    const path = join(root, file.path);
    const text = file.write(readFileSync(path, 'utf8'), version);
    if (versionsIn(file, text).some((found) => found !== version)) {
      throw new Error(`${file.path} did not take the version ${version}`);
    }
    return { path, text };
  });
  for (const { path, text } of next) {
    writeFileSync(path, text);
  }
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function verify(root, baseRef) {
  if (!/^[\w^~][\w./^~-]*$/.test(baseRef)) {
    throw new Error(`"${baseRef}" is not a git ref`);
  }
  const head = currentVersion(root);
  const base = JSON.parse(git(root, ['show', `${baseRef}:package.json`])).version;
  const title = process.env.VERSION_TITLE || git(root, ['log', '-1', '--format=%s']);
  const problem = checkBump({ base, head, title });
  if (problem) {
    throw new Error(problem);
  }
  return `${base} -> ${head} matches "${title}"`;
}

const usage = `usage: node scripts/version.mjs <command>
  current                 print the version, after checking every file agrees
  check                   same check, for CI
  bump <minor|patch>      feature: minor +1, patch 0. fix: patch +1
  set <version>           write one version everywhere (the 1.0.0 release, or a repair)
  verify --base-ref <ref> check the bump since <ref> against the pull request title`;

function main(root, [command, ...rest]) {
  if (command === 'current' || command === 'check') {
    return currentVersion(root);
  }
  if (command === 'bump' && rest.length === 1) {
    const version = nextVersion(currentVersion(root), rest[0]);
    writeVersion(root, version);
    return version;
  }
  if (command === 'set' && rest.length === 1) {
    writeVersion(root, rest[0]);
    return currentVersion(root);
  }
  if (command === 'verify' && rest.length === 2 && rest[0] === '--base-ref') {
    return verify(root, rest[1]);
  }
  throw new Error(usage);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    process.stdout.write(`${main(root, process.argv.slice(2))}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
