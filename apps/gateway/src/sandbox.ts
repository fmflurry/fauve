import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const botIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const blocked = 'Path must stay inside the golem sandbox';

export function isSandboxRelativePath(relativePath: string): boolean {
  if (relativePath.length === 0 || relativePath.length > 200) {
    return false;
  }
  if (relativePath.includes('\0') || relativePath.includes('\\') || relativePath.startsWith('/')) {
    return false;
  }
  return relativePath.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..');
}

export function writeSandboxFile(
  root: string,
  botId: string,
  relativePath: string,
  text: string,
): { ok: true; bytes: number } | { ok: false; message: string } {
  if (!botIdPattern.test(botId) || !isSandboxRelativePath(relativePath)) {
    return { ok: false, message: blocked };
  }
  const base = path.resolve(root, botId);
  const target = path.resolve(base, relativePath);
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  if (!target.startsWith(prefix)) {
    return { ok: false, message: blocked };
  }
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text, { encoding: 'utf8' });
  return { ok: true, bytes: Buffer.byteLength(text) };
}
