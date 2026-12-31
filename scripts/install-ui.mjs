import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

export function hasDisplay() {
  const { DISPLAY, WAYLAND_DISPLAY, SSH_CONNECTION } = process.env;
  return process.platform === 'linux' ? Boolean(DISPLAY || WAYLAND_DISPLAY) : !SSH_CONNECTION;
}

export async function launch(command, args) {
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  await once(child, 'spawn');
  child.unref();
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    return launch('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  }
  return launch(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]);
}

const types = {
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  png: 'image/png',
  webp: 'image/webp',
  ico: 'image/x-icon',
  webmanifest: 'application/manifest+json',
};

// One local page, one role selection. The URL fragment stays out of HTTP requests and referrers.
// Only a same-origin request with the secret can start a build. No paths or commands come from it,
// only the role and whether the gateway may update itself.
export async function graphicalChoice(root, requirements, open = openBrowser) {
  const token = randomBytes(32).toString('hex');
  const choice = Promise.withResolvers();
  let selected = false;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'",
    );
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.headers.host !== host) return res.writeHead(403).end();
    if (req.method === 'GET') {
      const file = req.url === '/' ? 'index.html' : req.url.slice(1);
      const asset = /^[-\w.]+\.(js|css|png|ico|webp|webmanifest|html)$/.exec(file);
      if (!asset) return res.writeHead(404).end();
      try {
        const data = await readFile(path.join(root, file));
        res.writeHead(200, { 'Content-Type': types[asset[1]] }).end(data);
      } catch {
        res.writeHead(404).end();
      }
      return;
    }
    if (
      req.method !== 'POST' ||
      req.headers.origin !== origin ||
      req.headers['x-fauve-install'] !== token
    ) {
      return res.writeHead(403).end();
    }
    if (selected) return res.writeHead(409).end();
    if (req.url === '/check') {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(requirements()));
      return;
    }
    const mode = req.url.slice(1);
    if (!['client', 'server', 'both'].includes(mode)) return res.writeHead(404).end();
    selected = true;
    clearTimeout(timeout);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.flushHeaders();
    const update = (data) => res.write(JSON.stringify(data) + '\n');
    choice.resolve({
      mode,
      autoUpdate: req.headers['x-fauve-auto-update'] === 'on',
      update,
      finish(data) {
        update(data);
        res.end();
        server.close();
      },
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const origin = 'http://' + host;
  const timeout = setTimeout(() => {
    server.close();
    choice.reject(new Error('Setup expired. Run the installer again.'));
  }, 15 * 60_000);
  try {
    await open(origin + '/#' + token);
  } catch {
    clearTimeout(timeout);
    server.close();
    return null;
  }
  return choice.promise;
}
