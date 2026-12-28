import { readFile, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const compressible = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.svg',
  '.txt',
]);
const hashedAsset = /-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|woff2)$/;
const gzipMinBytes = 1024;
const webAppPolicy =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://tile.openstreetmap.org; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' http: https: ws: wss:; frame-src 'self' http: https:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

const hostedMarker = '<meta name="fauve-gateway" content="same-origin" />';

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function pick(root: string, pathname: string): Promise<string | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.split(/[\\/]/).some((segment) => segment.startsWith('.'))) {
    return null;
  }
  const base = path.resolve(root);
  const file = path.resolve(base, `.${decoded}`);
  if (file !== base && !file.startsWith(base + path.sep)) {
    return null;
  }
  if (file !== base && (await isFile(file))) {
    return file;
  }
  if (path.extname(decoded) !== '') {
    return null;
  }
  const shell = path.join(base, 'index.html');
  return (await isFile(shell)) ? shell : null;
}

export async function hasWebBuild(root: string): Promise<boolean> {
  return isFile(path.join(path.resolve(root), 'index.html'));
}

export const updatingPageRetrySeconds = 5;

const updatingPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta http-equiv="refresh" content="${updatingPageRetrySeconds}" />
<meta name="color-scheme" content="dark" />
<meta name="theme-color" content="#161618" />
<title>Fauve is updating</title>
<style>
  /* The app's own colours (apps/desktop/src/styles.css): the app is dark only. */
  :root { --bg: #161618; --fg: #ececee; --muted: #9b9aa3; --ring: #28282d; --accent: #ff9a3c; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid; place-items: center; padding: 16px; box-sizing: border-box;
    background: var(--bg); color: var(--fg);
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    text-align: center;
  }
  main { max-width: 22rem; }
  .spinner {
    width: 36px; height: 36px; margin: 0 auto 20px; border-radius: 50%;
    border: 3px solid var(--ring); border-top-color: var(--accent);
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
  h1 { font-size: 1.25rem; font-weight: 600; margin: 0 0 6px; }
  p { margin: 0; color: var(--muted); }
</style>
</head>
<body>
<main>
<div class="spinner" aria-hidden="true"></div>
<h1>Fauve is updating, try again in a moment</h1>
<p>This page reloads by itself every few seconds.</p>
</main>
</body>
</html>
`;

export function sendUpdatingPage(res: ServerResponse): void {
  res.writeHead(503, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Retry-After': String(updatingPageRetrySeconds),
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(updatingPage);
}

export async function serveWebApp(
  res: ServerResponse,
  root: string,
  pathname: string,
  acceptEncoding?: string,
): Promise<boolean> {
  const file = await pick(root, pathname);
  if (file === null) {
    return false;
  }
  const extension = path.extname(file);
  const raw = await readFile(file);
  const content: Buffer =
    extension === '.html'
      ? Buffer.from(raw.toString('utf8').replace('<head>', `<head>${hostedMarker}`), 'utf8')
      : raw;
  const wantsGzip =
    compressible.has(extension) &&
    content.length >= gzipMinBytes &&
    typeof acceptEncoding === 'string' &&
    /\bgzip\b/i.test(acceptEncoding);
  const body = wantsGzip ? gzipSync(content) : content;
  const cacheControl = hashedAsset.test(path.basename(file))
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
  res.writeHead(200, {
    'Content-Type': types[extension] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    ...(extension === '.html' ? { 'Content-Security-Policy': webAppPolicy } : {}),
    ...(wantsGzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
  });
  res.end(body);
  return true;
}
