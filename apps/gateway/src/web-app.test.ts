import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

const offLoopback = { 'x-forwarded-for': '100.64.0.8' };
const indexHtml = '<!doctype html><html><head><title>Fauve</title></head><body></body></html>';

let cleanup: (() => Promise<void>) | undefined;
const roots: string[] = [];

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function rawGet(base: string, rawPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const target = new URL(base);
    const req = request(
      { host: target.hostname, port: target.port, path: rawPath, headers: offLoopback },
      (res) => {
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
        res.on('end', () => resolve(body));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function start(webRoot: string | undefined): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-web-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const server: Server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: '*',
    ids: () => crypto.randomUUID(),
    clock: () => new Date('2026-11-09T10:00:00.000Z'),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    token: 'host-token',
    trustLoopback: false,
    ...(webRoot === undefined ? {} : { webRoot }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanup = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return `http://127.0.0.1:${address.port}`;
}

async function webRoot(): Promise<string> {
  const parent = await mkdtemp(path.join(tmpdir(), 'fauve-web-parent-'));
  roots.push(parent);
  const root = path.join(parent, 'browser');
  await mkdir(root);
  await writeFile(path.join(root, 'index.html'), indexHtml);
  await writeFile(path.join(root, 'main-ABC.js'), 'console.log(1);');
  await writeFile(path.join(root, 'manifest.webmanifest'), '{"name":"Fauve"}');
  await mkdir(path.join(root, 'media'));
  await writeFile(path.join(root, 'media', 'icon.png'), 'png');
  await writeFile(path.join(root, 'fat-chaton-guide.webp'), 'webp');
  return root;
}

describe('the host serves its own web app', () => {
  it('serves the app shell with no token and marks it as served by this gateway', async () => {
    const base = await start(await webRoot());
    const response = await fetch(`${base}/`, { headers: offLoopback });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
    const body = await response.text();
    expect(body).toContain('<meta name="fauve-gateway" content="same-origin" />');
    expect(body).toContain('<title>Fauve</title>');
  });

  it('caches content-hashed bundles immutably and gzips compressible assets', async () => {
    const root = await webRoot();
    const bundle = 'console.log("fauve");\n'.repeat(120);
    await writeFile(path.join(root, 'main-ABCDEF12.js'), bundle);
    const base = await start(root);
    const response = await fetch(`${base}/main-ABCDEF12.js`, {
      headers: { ...offLoopback, 'accept-encoding': 'gzip' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(response.headers.get('vary')).toBe('Accept-Encoding');
    expect(await response.text()).toBe(bundle);
  });

  it('serves built files with their type, and the shell for an app route', async () => {
    const base = await start(await webRoot());
    const script = await fetch(`${base}/main-ABC.js`, { headers: offLoopback });
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(script.headers.get('cache-control')).toBe('no-cache');
    expect(await script.text()).toBe('console.log(1);');
    const manifest = await fetch(`${base}/manifest.webmanifest`, { headers: offLoopback });
    expect(manifest.headers.get('content-type')).toBe('application/manifest+json');
    const icon = await fetch(`${base}/media/icon.png`, { headers: offLoopback });
    expect(icon.headers.get('content-type')).toBe('image/png');
    const guide = await fetch(`${base}/fat-chaton-guide.webp`, { headers: offLoopback });
    expect(guide.headers.get('content-type')).toBe('image/webp');
    const route = await fetch(`${base}/settings`, { headers: offLoopback });
    expect(route.status).toBe(200);
    expect(await route.text()).toContain('fauve-gateway');
  });

  it('never serves a file outside the web root', async () => {
    const root = await webRoot();
    await writeFile(path.join(path.dirname(root), 'secret.txt'), 'secret');
    await writeFile(path.join(root, '.env'), 'FAUVE_GATEWAY_TOKEN=secret');
    const base = await start(root);
    for (const probe of [
      '/../secret.txt',
      '/%2e%2e/secret.txt',
      '/..%2fsecret.txt',
      '/media/../../secret.txt',
      '/.env',
    ]) {
      expect(await rawGet(base, probe)).not.toContain('secret');
    }
  });

  it('keeps the API behind the token', async () => {
    const base = await start(await webRoot());
    expect((await fetch(`${base}/v1/bots`, { headers: offLoopback })).status).toBe(401);
    expect((await fetch(`${base}/health`, { headers: offLoopback })).status).toBe(401);
    expect((await fetch(`${base}/v1/nope`, { headers: offLoopback })).status).toBe(401);
  });

  it('serves a page that reloads, not a 401, while the web root has no build', async () => {
    const base = await start(path.join(tmpdir(), 'fauve-web-missing'));
    for (const route of ['/', '/settings', '/main-ABC.js']) {
      const response = await fetch(`${base}${route}`, { headers: offLoopback });
      expect(response.status).toBe(503);
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('retry-after')).toBe('5');
      expect(response.headers.get('content-security-policy')).toBe(
        "default-src 'none'; style-src 'unsafe-inline'",
      );
      const body = await response.text();
      expect(body).toContain('Fauve is updating, try again in a moment');
      expect(body).toContain('<meta http-equiv="refresh" content="5" />');
      expect(body).not.toContain('<script');
      expect(body).not.toContain('fauve-gateway');
      expect(body).not.toContain('token');
    }
  });

  it('serves the page when the shell is gone mid-swap, and the app again once it is back', async () => {
    const root = await webRoot();
    const base = await start(root);
    await rm(path.join(root, 'index.html'));
    const during = await fetch(`${base}/`, { headers: offLoopback });
    expect(during.status).toBe(503);
    expect(await during.text()).toContain('Fauve is updating');
    await writeFile(path.join(root, 'index.html'), indexHtml);
    const after = await fetch(`${base}/`, { headers: offLoopback });
    expect(after.status).toBe(200);
    expect(await after.text()).toContain('<title>Fauve</title>');
  });

  it('keeps the API behind the token while the web root has no build', async () => {
    const base = await start(path.join(tmpdir(), 'fauve-web-missing'));
    for (const route of ['/v1/bots', '/v1/me', '/v1/nope', '/v1', '/health']) {
      const response = await fetch(`${base}${route}`, { headers: offLoopback });
      expect(response.status).toBe(401);
      expect(response.headers.get('content-type')).toContain('application/json');
    }
    const post = await fetch(`${base}/`, { method: 'POST', headers: offLoopback });
    expect(post.status).toBe(401);
    const withToken = await fetch(`${base}/v1/me`, {
      headers: { ...offLoopback, authorization: 'Bearer host-token' },
    });
    expect(withToken.status).toBe(200);
  });

  it('serves nothing when no web root is set', async () => {
    const base = await start(undefined);
    expect((await fetch(`${base}/`, { headers: offLoopback })).status).toBe(401);
  });
});
