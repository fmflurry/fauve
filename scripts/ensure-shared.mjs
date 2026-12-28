import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { binCommand } from './command.mjs';

if (process.env.FAUVE_SHARED_BUILT !== '1') {
  const { command, args, shell } = binCommand('pnpm', ['--filter', '@fauve/shared', 'build']);
  const result = spawnSync(command, args, { stdio: 'inherit', shell });
  if (result.error) {
    throw result.error;
  }
  process.exitCode = result.status ?? 1;
}
