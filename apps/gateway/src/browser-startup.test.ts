import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

it('warns about explicit fake mode and returns an actionable permanent live-view error', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-startup-'));
  const reservation = createServer();
  await new Promise<void>((resolve) => reservation.listen(0, '127.0.0.1', resolve));
  const address = reservation.address();
  if (address === null || typeof address === 'string') {
    throw new Error('No test port');
  }
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      NODE_OPTIONS: '--experimental-sqlite',
      FAUVE_HOST: '127.0.0.1',
      FAUVE_PORT: String(address.port),
      FAUVE_DATA_DIR: dir,
      FAUVE_PROVIDER: 'echo',
      FAUVE_BROWSER_DRIVER: 'fake',
      FAUVE_SCHEDULER: 'off',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  try {
    await new Promise<void>((resolve, reject) => {
      // The start needs about 2 s of CPU, which took up to 30 s on a busy machine.
      const timer = setTimeout(() => reject(new Error('Gateway startup timed out')), 90_000);
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
        if (stdout.includes('Fauve gateway listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once('error', reject);
      child.once('exit', () => {
        clearTimeout(timer);
        reject(new Error(`Gateway exited before startup: ${stderr}`));
      });
    });
    expect(stderr).toContain('FAUVE_BROWSER_DRIVER=fake');
    expect(stderr).toContain('restart the gateway');
    const base = `http://127.0.0.1:${address.port}`;
    const created = await fetch(`${base}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Simulated browser' }),
    });
    const bot = (await created.json()) as { id: string };
    const route = `${base}/v1/bots/${bot.id}/browser`;
    const opened = await fetch(`${route}/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(opened.status).toBe(200);
    const response = await fetch(`${route}/live`);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        code: 'browser_live_unsupported',
        message:
          'The gateway uses FAUVE_BROWSER_DRIVER=fake: navigation is simulated and live view is unavailable. Set it to playwright or unset it on the gateway host, then restart the gateway.',
      },
    });
  } finally {
    child.kill('SIGTERM');
    await exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
