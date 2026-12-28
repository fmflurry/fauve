import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createNodePoll } from './node-poll.js';

const gatewayRoot = fileURLToPath(new URL('..', import.meta.url));

describe('device node poll', () => {
  it('keeps the timer referenced until stop', async () => {
    let calls = 0;
    const poll = createNodePoll(async () => {
      calls += 1;
    }, 30);
    expect(poll.timer.hasRef()).toBe(true);
    poll.stop();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(calls).toBe(0);
  });

  it('keeps polling after a failure', async () => {
    const poll = createNodePoll(async () => {
      throw new Error('Device heartbeat failed');
    }, 20);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(poll.timer.hasRef()).toBe(true);
    poll.stop();
  });

  it('stays alive until SIGTERM', async () => {
    const env = { ...process.env };
    delete env.FAUVE_NODE_ONCE;
    env.FAUVE_DEVICE_TOKEN = 'token';
    env.FAUVE_DEVICE_ID = '00000000-0000-4000-8000-000000000001';
    env.FAUVE_GATEWAY_URL = 'http://127.0.0.1:9';
    env.FAUVE_COMPUTER_DRIVER = 'fake';
    env.FAUVE_BROWSER_DRIVER = 'fake';
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/node-main.ts'], {
      cwd: gatewayRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    const started = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(stderr || 'node poll did not start')),
        12_000,
      );
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
        if (stderr.trim().length > 0) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const exited = once(child, 'exit');
    await started;
    expect(child.exitCode, stderr).toBeNull();
    child.kill('SIGTERM');
    const [code, signal] = await exited;
    expect(signal).toBeNull();
    expect(code).toBe(0);
    if (child.exitCode === null) {
      child.kill('SIGKILL');
    }
  }, 20_000);
});
