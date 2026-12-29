import { execFile } from 'node:child_process';
import { hostname } from 'node:os';

export type HostExecResult = { code: number; stdout: string; stderr: string };
export type HostExec = (
  file: string,
  args: readonly string[],
  stdin?: string,
) => Promise<HostExecResult>;

export const runHostCommand: HostExec = (file, args, stdin) =>
  new Promise((resolve) => {
    const child = execFile(
      file,
      [...args],
      { timeout: 20_000, maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ code, stdout: String(stdout), stderr: String(stderr).slice(0, 500) });
      },
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(stdin ?? '');
  });

export async function macComputerName(exec: HostExec = runHostCommand): Promise<string> {
  const named = await exec('/usr/sbin/scutil', ['--get', 'ComputerName']);
  const name = named.code === 0 ? named.stdout.trim() : '';
  return name.length > 0 ? name : hostname();
}
