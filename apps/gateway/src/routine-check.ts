import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { checkScriptName, type Routine } from '@fauve/shared';

const execute = promisify(execFile);

// This directory is provisioned by the host operator, outside golem workspaces.
// Only an explicit negative answer may suppress a scheduled run.
export async function skipByScript(
  name: string,
  routine: Routine,
  root = process.env['FAUVE_ROUTINE_CHECKS'],
  chatChanged?: boolean,
): Promise<boolean> {
  if (!root || !isAbsolute(root) || !checkScriptName.safeParse(name).success) return false;
  try {
    const cwd = await realpath(root);
    const file = join(cwd, name);
    if (!(await lstat(file)).isFile()) return false;
    const { stdout } = await execute(file, [], {
      cwd,
      timeout: 10_000,
      killSignal: 'SIGKILL',
      maxBuffer: 65536,
      encoding: 'utf8',
      env: {
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin',
        FAUVE_BOT_ID: routine.botId,
        FAUVE_ROUTINE_ID: routine.id,
        FAUVE_CHAT_CHANGED: chatChanged === false ? '0' : '1',
      },
    });
    const last = stdout.trim().split('\n').at(-1);
    const result: unknown = JSON.parse(last ?? '');
    return (
      typeof result === 'object' &&
      result !== null &&
      'wakeAgent' in result &&
      result.wakeAgent === false
    );
  } catch {
    return false;
  }
}
