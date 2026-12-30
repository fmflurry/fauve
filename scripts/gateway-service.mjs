/* global setInterval */
// The program of the Windows scheduled task that install.mjs registers. Task Scheduler keeps no
// log, does not start a crashed program again, and only ends the first process of a task.
import { spawn, spawnSync } from 'node:child_process';
import { openSync, readFileSync, writeSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

const { cwd, env, logFile } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const log = openSync(logFile, 'a');
const task = process.ppid;
let gateway;

setInterval(() => {
  try {
    process.kill(task, 0);
  } catch {
    if (gateway.exitCode === null && gateway.signalCode === null) {
      // The agents the gateway started must stop with it.
      spawnSync('taskkill', ['/PID', String(gateway.pid), '/T', '/F'], { windowsHide: true });
      gateway.kill();
    }
    process.exit();
  }
}, 1_000);

for (;;) {
  gateway = spawn(process.execPath, ['--experimental-sqlite', 'dist/index.js'], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  const reason = await new Promise((resolve) => {
    gateway.once('error', (error) => resolve(error.message));
    gateway.once('exit', (code, signal) => resolve(signal ?? `exit ${code}`));
  });
  writeSync(log, `${new Date().toISOString()} Gateway stopped (${reason}). Next start in 5 s.\n`);
  await delay(5_000);
}
