import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { binCommand } from './command.mjs';

// pnpm prefixes each workspace's output. Inspect diagnostic markers, not e.g. a
// filename containing "warning" or an application string printed in a code frame.
export function isBuildWarning(line) {
  const message = stripVTControlCharacters(line)
    .replace(/^\S+ (?:pre|post)?build: /, '')
    .trim();
  return /^(?:▲\s*)?\[warn(?:ing)?\]|^warn(?:ing)?(?:\s|:)|^\(node:\d+\).*Warning:|^\(!\)|^⚠/i.test(
    message,
  );
}

export async function strictBuild(
  { command, args, shell },
  label,
  cwd = process.cwd(),
  env = process.env,
) {
  const child = spawn(command, args, { cwd, shell, env, stdio: ['inherit', 'pipe', 'pipe'] });
  let warned = false;
  function monitor(input, output) {
    input.pipe(output, { end: false });
    // readline joins split chunks and emits the final line even without a newline.
    createInterface({ input, crlfDelay: Infinity }).on('line', (line) => {
      if (isBuildWarning(line)) warned = true;
    });
  }
  monitor(child.stdout, process.stdout);
  monitor(child.stderr, process.stderr);
  const [code, signal] = await once(child, 'close');
  if (code !== 0) throw new Error(`${label} failed (${signal ?? `exit ${code}`})`);
  if (warned) throw new Error(`${label} failed because warnings are treated as errors.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await strictBuild(binCommand('pnpm', ['--filter', '@fauve/shared', 'build']), 'Shared build');
    await strictBuild(
      binCommand('pnpm', [
        '-r',
        '--filter',
        '!@fauve/shared',
        '--if-present',
        'build',
        ...process.argv.slice(2),
      ]),
      'Workspace build',
      process.cwd(),
      { ...process.env, FAUVE_SHARED_BUILT: '1' },
    );
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
