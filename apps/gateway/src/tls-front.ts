import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import https from 'node:https';
import { createSecureContext } from 'node:tls';

const minVersion = 'TLSv1.2';

export type TlsConfig = {
  readonly certPath: string;
  readonly keyPath: string;
  readonly host: string;
  readonly port: number;
};

export type TlsPem = {
  readonly cert: Buffer;
  readonly key: Buffer;
};

function text(env: NodeJS.ProcessEnv, key: string): string {
  return (env[key] ?? '').trim();
}

function tlsPort(raw: string): number {
  const parsed = /^[0-9]+$/.test(raw) ? Number(raw) : 0;
  if (parsed < 1 || parsed > 65535) {
    throw new Error('FAUVE_TLS_PORT must be an integer from 1 to 65535');
  }
  return parsed;
}

export function readTlsConfig(env: NodeJS.ProcessEnv, plainPort: number): TlsConfig | null {
  const certPath = text(env, 'FAUVE_TLS_CERT');
  const keyPath = text(env, 'FAUVE_TLS_KEY');
  if (certPath.length === 0 && keyPath.length === 0) {
    return null;
  }
  if (certPath.length === 0 || keyPath.length === 0) {
    throw new Error('FAUVE_TLS_CERT and FAUVE_TLS_KEY must be set together');
  }
  const port = tlsPort(text(env, 'FAUVE_TLS_PORT') || '4938');
  if (port === plainPort) {
    throw new Error('FAUVE_TLS_PORT must differ from FAUVE_PORT');
  }
  return { certPath, keyPath, host: text(env, 'FAUVE_TLS_HOST') || '0.0.0.0', port };
}

const unusablePair = 'FAUVE_TLS_CERT and FAUVE_TLS_KEY do not make a usable certificate';

function readPem(file: string, variable: string): { bytes: Buffer; mode: number } {
  let descriptor: number | undefined;
  try {
    descriptor = openSync(file, 'r');
    return { bytes: readFileSync(descriptor), mode: fstatSync(descriptor).mode };
  } catch {
    throw new Error(`${variable} cannot be read`);
  } finally {
    if (descriptor !== undefined) {
      closeSync(descriptor);
    }
  }
}

export function loadTlsPem(
  config: Pick<TlsConfig, 'certPath' | 'keyPath'>,
): TlsPem & { readonly keyReadableByOthers: boolean } {
  const cert = readPem(config.certPath, 'FAUVE_TLS_CERT').bytes;
  const key = readPem(config.keyPath, 'FAUVE_TLS_KEY');
  try {
    createSecureContext({ cert, key: key.bytes, minVersion });
  } catch {
    throw new Error(unusablePair);
  }
  const keyReadableByOthers = process.platform !== 'win32' && (key.mode & 0o077) !== 0;
  return { cert, key: key.bytes, keyReadableByOthers };
}

export function createTlsFront(target: Server, pem: TlsPem): https.Server {
  try {
    const front = https.createServer({ cert: pem.cert, key: pem.key, minVersion }, (req, res) => {
      target.emit('request', req, res);
    });
    front.on('upgrade', (req, socket, head) => {
      if (!target.emit('upgrade', req, socket, head)) socket.destroy();
    });
    return front;
  } catch {
    throw new Error(unusablePair);
  }
}

export function listenTlsFront(
  front: https.Server,
  at: Pick<TlsConfig, 'host' | 'port'>,
  note: (line: string) => void,
  opened?: () => void,
): void {
  front.on('error', (error: NodeJS.ErrnoException) => {
    const code = error.code ?? 'error';
    note(
      front.listening
        ? `HTTPS listener error (${code})`
        : `HTTPS did not start on ${at.host}:${at.port} (${code}). Check FAUVE_TLS_HOST and FAUVE_TLS_PORT. The plain listener keeps serving.`,
    );
  });
  front.listen(at.port, at.host, opened);
}
