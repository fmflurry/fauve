import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { guardPeers } from './peer-guard.js';
import { createTlsFront, listenTlsFront, loadTlsPem, readTlsConfig } from './tls-front.js';

let dir = '';
let certPath = '';
let keyPath = '';

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fauve-tls-'));
  certPath = path.join(dir, 'cert.pem');
  keyPath = path.join(dir, 'key.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '2',
      '-subj',
      '/CN=fauve.test',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  chmodSync(keyPath, 0o600);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('tls config', () => {
  it('is off without a certificate', () => {
    expect(readTlsConfig({}, 4937)).toBeNull();
    expect(readTlsConfig({ FAUVE_TLS_CERT: ' ', FAUVE_TLS_KEY: '' }, 4937)).toBeNull();
  });

  it('reads the certificate, the key, and where to listen', () => {
    expect(
      readTlsConfig({ FAUVE_TLS_CERT: ' /etc/g/cert.pem ', FAUVE_TLS_KEY: '/etc/g/key.pem' }, 4937),
    ).toEqual({
      certPath: '/etc/g/cert.pem',
      keyPath: '/etc/g/key.pem',
      host: '0.0.0.0',
      port: 4938,
    });
    expect(
      readTlsConfig(
        {
          FAUVE_TLS_CERT: 'cert.pem',
          FAUVE_TLS_KEY: 'key.pem',
          FAUVE_TLS_HOST: '192.168.1.10',
          FAUVE_TLS_PORT: '8443',
        },
        4937,
      ),
    ).toEqual({ certPath: 'cert.pem', keyPath: 'key.pem', host: '192.168.1.10', port: 8443 });
  });

  it('refuses half a pair, a bad port, and the plain listener port', () => {
    expect(() => readTlsConfig({ FAUVE_TLS_CERT: 'cert.pem' }, 4937)).toThrow(
      'FAUVE_TLS_CERT and FAUVE_TLS_KEY must be set together',
    );
    expect(() => readTlsConfig({ FAUVE_TLS_KEY: 'key.pem' }, 4937)).toThrow(
      'FAUVE_TLS_CERT and FAUVE_TLS_KEY must be set together',
    );
    const pair = { FAUVE_TLS_CERT: 'cert.pem', FAUVE_TLS_KEY: 'key.pem' };
    for (const port of ['0', '65536', 'https', '44 3']) {
      expect(() => readTlsConfig({ ...pair, FAUVE_TLS_PORT: port }, 4937), port).toThrow(
        'FAUVE_TLS_PORT must be an integer from 1 to 65535',
      );
    }
    expect(() => readTlsConfig({ ...pair, FAUVE_TLS_PORT: '4937' }, 4937)).toThrow(
      'FAUVE_TLS_PORT must differ from FAUVE_PORT',
    );
    expect(() => readTlsConfig(pair, 4938)).toThrow('FAUVE_TLS_PORT must differ from FAUVE_PORT');
  });
});

describe('tls files', () => {
  it('loads the pair and says when other users can read the key', () => {
    const tight = loadTlsPem({ certPath, keyPath });
    expect(tight.cert.toString('utf8')).toContain('BEGIN CERTIFICATE');
    expect(tight.key.toString('utf8')).toContain('PRIVATE KEY');
    expect(tight.keyReadableByOthers).toBe(false);
    const loosePath = path.join(dir, 'loose-key.pem');
    writeFileSync(loosePath, readFileSync(keyPath));
    chmodSync(loosePath, 0o644);
    expect(loadTlsPem({ certPath, keyPath: loosePath }).keyReadableByOthers).toBe(
      process.platform !== 'win32',
    );
  });

  it('names the variable of a file it cannot read, never the file content', () => {
    expect(() => loadTlsPem({ certPath: path.join(dir, 'missing.pem'), keyPath })).toThrow(
      'FAUVE_TLS_CERT cannot be read',
    );
    expect(() => loadTlsPem({ certPath, keyPath: path.join(dir, 'missing.pem') })).toThrow(
      'FAUVE_TLS_KEY cannot be read',
    );
  });

  it('stops on a pair that is no certificate, before anything else starts', () => {
    const notKey = path.join(dir, 'not-a-key.pem');
    writeFileSync(notKey, 'not a key', { mode: 0o600 });
    let message = '';
    try {
      loadTlsPem({ certPath, keyPath: notKey });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe('FAUVE_TLS_CERT and FAUVE_TLS_KEY do not make a usable certificate');
    expect(message).not.toContain(dir);
  });
});

function get(port: number, ca: Buffer): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host: '127.0.0.1', port, path: '/hello', ca, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('tls front', () => {
  it('serves the gateway handler over HTTPS with the peer address', async () => {
    const target: Server = createServer((req, res) => {
      res.end(`${req.method} ${req.url} from ${req.socket.remoteAddress}`);
    });
    const pem = loadTlsPem({ certPath, keyPath });
    const front = createTlsFront(target, pem);
    const port = await new Promise<number>((resolve) => {
      front.listen(0, '127.0.0.1', () => resolve((front.address() as AddressInfo).port));
    });
    await expect(get(port, pem.cert)).resolves.toEqual({
      status: 200,
      body: 'GET /hello from 127.0.0.1',
    });
    front.closeAllConnections();
    await new Promise<void>((resolve) => front.close(() => resolve()));
  });

  it('ends a refused peer before the handshake, so no request reaches the gateway', async () => {
    let requests = 0;
    const target: Server = createServer((_req, res) => {
      requests += 1;
      res.end('hello');
    });
    const pem = loadTlsPem({ certPath, keyPath });
    const front = createTlsFront(target, pem);
    guardPeers(front, () => false);
    const port = await new Promise<number>((resolve) => {
      front.listen(0, '127.0.0.1', () => resolve((front.address() as AddressInfo).port));
    });
    await expect(get(port, pem.cert)).rejects.toThrow();
    expect(requests).toBe(0);
    front.closeAllConnections();
    await new Promise<void>((resolve) => front.close(() => resolve()));
  });

  it('passes a secure live socket through the same upgrade handler', async () => {
    const target = createServer();
    const sockets = new WebSocketServer({ noServer: true });
    target.on('upgrade', (req, socket, head) => {
      sockets.handleUpgrade(req, socket, head, (ws) => ws.close(1000, req.url));
    });
    const pem = loadTlsPem({ certPath, keyPath });
    const front = createTlsFront(target, pem);
    front.listen(0, '127.0.0.1');
    await once(front, 'listening');
    const ws = new WebSocket(
      'wss://127.0.0.1:' + (front.address() as AddressInfo).port + '/v1/computers/live',
      { ca: pem.cert },
    );
    try {
      const [code, path] = await once(ws, 'close');
      expect(code).toBe(1000);
      expect(path.toString()).toBe('/v1/computers/live');
    } finally {
      ws.terminate();
      sockets.close();
      front.close();
    }
  });

  it('refuses a certificate and key that do not belong together', () => {
    const target: Server = createServer();
    const pem = loadTlsPem({ certPath, keyPath });
    expect(() => createTlsFront(target, { cert: pem.cert, key: Buffer.from('not a key') })).toThrow(
      'FAUVE_TLS_CERT and FAUVE_TLS_KEY do not make a usable certificate',
    );
  });

  it('says when its port is taken and leaves the process running', async () => {
    const holder = createServer();
    const taken = await new Promise<number>((resolve) => {
      holder.listen(0, '127.0.0.1', () => resolve((holder.address() as AddressInfo).port));
    });
    const front = createTlsFront(createServer(), loadTlsPem({ certPath, keyPath }));
    const lines: string[] = [];
    const opened: string[] = [];
    listenTlsFront(
      front,
      { host: '127.0.0.1', port: taken },
      (line) => lines.push(line),
      () => opened.push('open'),
    );
    await expect.poll(() => lines.length, { timeout: 2_000 }).toBe(1);
    expect(lines[0]).toBe(
      `HTTPS did not start on 127.0.0.1:${taken} (EADDRINUSE). Check FAUVE_TLS_HOST and FAUVE_TLS_PORT. The plain listener keeps serving.`,
    );
    expect(opened).toEqual([]);
    expect(front.listening).toBe(false);
    await new Promise<void>((resolve) => holder.close(() => resolve()));
  });

  it('opens its port and says so', async () => {
    const front = createTlsFront(createServer(), loadTlsPem({ certPath, keyPath }));
    const lines: string[] = [];
    await new Promise<void>((resolve) => {
      listenTlsFront(front, { host: '127.0.0.1', port: 0 }, (line) => lines.push(line), resolve);
    });
    expect(front.listening).toBe(true);
    expect(lines).toEqual([]);
    const tooMany = Object.assign(new Error('accept EMFILE'), { code: 'EMFILE' });
    front.emit('error', tooMany);
    front.emit('error', tooMany);
    expect(lines).toEqual(['HTTPS listener error (EMFILE)', 'HTTPS listener error (EMFILE)']);
    await new Promise<void>((resolve) => front.close(() => resolve()));
  });
});
