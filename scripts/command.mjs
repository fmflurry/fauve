import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

export function angularCliBin(cwd) {
  const require = createRequire(path.join(cwd, 'package.json'));
  const manifestPath = require.resolve('@angular/cli/package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.ng;
  if (typeof bin !== 'string' || bin === '') {
    throw new Error(`${manifestPath} names no ng bin`);
  }
  return path.join(path.dirname(manifestPath), bin);
}

export function ngCommand(
  args,
  { platform = process.platform, cwd = process.cwd(), node = process.execPath } = {},
) {
  if (platform === 'win32') {
    return { command: node, args: [angularCliBin(cwd), ...args], shell: false };
  }
  return { command: 'ng', args: [...args], shell: false };
}

const plainWindowsArg = /^[A-Za-z0-9_\-+=.,:/\\@]+$/;

/**
 * One argument quoted for the cmd.exe line Node builds when `shell` is true: it joins the command
 * and its arguments with spaces and quotes nothing, so a path with a space would split in two.
 */
export function quoteWindowsArg(arg) {
  const text = String(arg);
  if (plainWindowsArg.test(text)) {
    return text;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * The command that runs a `.bin` tool such as `pnpm` given by name. On Windows it goes through
 * cmd.exe, which finds `pnpm.cmd`, with each argument quoted; elsewhere it runs with no shell and
 * the arguments untouched.
 */
export function binCommand(command, args, { platform = process.platform } = {}) {
  if (platform === 'win32') {
    return { command, args: args.map(quoteWindowsArg), shell: true };
  }
  return { command, args: [...args], shell: false };
}
