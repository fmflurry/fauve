import { assertSafeBundle } from './bundle-safety.mjs';
import { strictBuild } from './strict-build.mjs';
import { mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ngCommand } from './command.mjs';

const stagingPrefix = (distDir) => `.${path.basename(distDir)}-next-`;

async function isFile(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

async function removeAbandonedStaging(distDir) {
  const parent = path.dirname(distDir);
  const prefix = stagingPrefix(distDir);
  let entries;
  try {
    entries = await readdir(parent);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith(prefix)) {
      continue;
    }
    const pid = Number(entry.slice(prefix.length).split('-')[0]);
    if (Number.isInteger(pid) && pid > 0 && (pid === process.pid || isAlive(pid))) {
      continue;
    }
    await rm(path.join(parent, entry), { recursive: true, force: true });
  }
}

function errorCode(error) {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/**
 * Runs `build(stagingDir)`, which must write `<stagingDir>/browser/index.html`, then swaps that
 * `browser` folder in for `<distDir>/browser`. Throws, with the old build left in place, when the
 * build fails or writes no app shell.
 */
export async function deployWebBuild({ distDir, build }) {
  const parent = path.dirname(distDir);
  await mkdir(parent, { recursive: true });
  await removeAbandonedStaging(distDir);
  const staging = await mkdtemp(path.join(parent, `${stagingPrefix(distDir)}${process.pid}-`));
  try {
    await build(staging);
    const next = path.join(staging, 'browser');
    if (!(await isFile(path.join(next, 'index.html')))) {
      throw new Error('the build wrote no browser/index.html; the previous build stays in place');
    }
    assertSafeBundle(next);
    await mkdir(distDir, { recursive: true });
    const live = path.join(distDir, 'browser');
    const previous = path.join(staging, 'previous-browser');
    let hadPrevious = true;
    try {
      await rename(live, previous);
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        throw error;
      }
      hadPrevious = false;
    }
    try {
      await rename(next, live);
    } catch (error) {
      if (hadPrevious) {
        await rename(previous, live);
      }
      throw error;
    }
    for (const entry of await readdir(staging)) {
      if (entry === 'previous-browser') {
        continue;
      }
      await rm(path.join(distDir, entry), { recursive: true, force: true });
      await rename(path.join(staging, entry), path.join(distDir, entry));
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

function ngBuild(cwd, extraArgs) {
  return (staging) => {
    const ng = ngCommand(['build', '--output-path', staging, ...extraArgs], { cwd });
    return strictBuild(ng, 'ng build', cwd);
  };
}

async function main() {
  const desktopDir = process.cwd();
  const distDir = path.join(desktopDir, 'dist', 'desktop');
  try {
    await deployWebBuild({ distDir, build: ngBuild(desktopDir, process.argv.slice(2)) });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`web app in place at ${path.join(distDir, 'browser')}\n`);
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
