import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

it('opens a real browser with a JPEG live view when no driver is injected', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-default-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: '*',
    ids: randomUUID,
    clock: () => new Date(),
    rateLimitMax: 1000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    profilesRoot: path.join(dir, 'profiles'),
    approvalTimeoutMs: 5000,
  });
  const controller = new AbortController();
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('Gateway did not listen');
    }
    const base = `http://127.0.0.1:${address.port}`;
    const created = await fetch(`${base}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Real browser' }),
    });
    const bot = (await created.json()) as { id: string };
    const route = `${base}/v1/bots/${bot.id}/browser`;
    const opened = await fetch(`${route}/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({ phase: 'taken_over' });

    const response = await fetch(`${route}/live`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
    });
    expect(response.status, await errorBody(response)).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    if (response.body === null) {
      throw new Error('No live stream');
    }
    const reader = response.body.getReader();
    let stream = '';
    while (!stream.includes('"type":"browser.frame"')) {
      const chunk = await reader.read();
      if (chunk.done) {
        throw new Error('Live view ended before a frame');
      }
      stream += new TextDecoder().decode(chunk.value);
    }
    while (!stream.includes('\n\n')) {
      const chunk = await reader.read();
      if (chunk.done) {
        throw new Error('Live view ended during a frame');
      }
      stream += new TextDecoder().decode(chunk.value);
    }
    const data = stream
      .split('\n')
      .find((line) => line.startsWith('data: ') && line.includes('"type":"browser.frame"'));
    const frame = JSON.parse(data?.slice(6) ?? '{}') as { type: string; jpeg: string };
    expect(frame.type).toBe('browser.frame');
    expect(Buffer.from(frame.jpeg, 'base64').subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));

    controller.abort();
    const deleted = await fetch(`${base}/v1/bots/${bot.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
  } finally {
    controller.abort();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);

async function errorBody(response: Response): Promise<string> {
  return response.ok ? '' : response.text();
}
