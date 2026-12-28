import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { binCommand } from './command.mjs';

function run(command, args, env = process.env) {
  const resolved = binCommand(command, args);
  const result = spawnSync(resolved.command, resolved.args, {
    stdio: 'inherit',
    shell: resolved.shell,
    env,
  });
  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

const sharedStatus = run('pnpm', ['--filter', '@fauve/shared', 'build']);
if (sharedStatus !== 0) {
  process.exitCode = sharedStatus;
} else {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    process.exitCode = 1;
  } else {
    process.exitCode = run(command, args, { ...process.env, FAUVE_SHARED_BUILT: '1' });
  }
}
