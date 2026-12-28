import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { opendir, readdir, realpath, stat } from 'node:fs/promises';
import { fileTextMaxLength } from '@fauve/shared';
import path from 'node:path';
import { isSandboxRelativePath } from './sandbox.js';

const botIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ContainedWrite = { ok: true; bytes: number } | { ok: false; message: string };

export function writeContainedFile(input: {
  root: string;
  botId?: string;
  relativePath: string;
  text: string;
  blocked: string;
}): ContainedWrite {
  return writeContained(input, input.text);
}

export function writeContainedBytes(input: {
  root: string;
  botId?: string;
  relativePath: string;
  bytes: Buffer;
  blocked: string;
}): ContainedWrite {
  return writeContained(input, input.bytes);
}

function writeContained(
  input: { root: string; botId?: string; relativePath: string; blocked: string },
  data: string | Buffer,
): ContainedWrite {
  const target = containedPath(input.root, input.relativePath, input.botId);
  if (target === null) {
    return { ok: false, message: input.blocked };
  }
  const base = contentBase(input.root, input.botId);
  mkdirSync(base, { recursive: true });
  if (!realInside(base, existingAncestor(target, base))) {
    return { ok: false, message: input.blocked };
  }
  mkdirSync(path.dirname(target), { recursive: true });
  if (!realInside(base, target)) {
    return { ok: false, message: input.blocked };
  }
  if (typeof data === 'string') {
    writeFileSync(target, data, { encoding: 'utf8' });
    return { ok: true, bytes: Buffer.byteLength(data) };
  }
  writeFileSync(target, data);
  return { ok: true, bytes: data.length };
}

export function removeContainedFolder(root: string, relativePath: string, botId?: string): void {
  const target = containedPath(root, relativePath, botId);
  if (target === null) {
    return;
  }
  const stats = lstatSync(target, { throwIfNoEntry: false });
  if (stats === undefined) {
    return;
  }
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    rmSync(target, { force: true });
    return;
  }
  if (realInside(contentBase(root, botId), target)) {
    rmSync(target, { recursive: true, force: true });
  }
}

export function containedPath(root: string, relativePath: string, botId?: string): string | null {
  if (!isSandboxRelativePath(relativePath)) {
    return null;
  }
  if (botId !== undefined && !botIdPattern.test(botId)) {
    return null;
  }
  const base = path.resolve(root, botId ?? '');
  const target = path.resolve(base, relativePath);
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  return target.startsWith(prefix) ? target : null;
}

export function readContainedFile(
  root: string,
  relativePath: string,
  botId?: string,
): string | null {
  const target = containedPath(root, relativePath, botId);
  if (target === null) {
    return null;
  }
  if (!realInside(contentBase(root, botId), target)) {
    return null;
  }
  try {
    const stats = statSync(target);
    return stats.isFile() && stats.size <= 4 * fileTextMaxLength
      ? readFileSync(target, 'utf8')
      : null;
  } catch {
    return null;
  }
}

export function readContainedBytes(
  root: string,
  relativePath: string,
  botId: string | undefined,
  maxBytes: number,
): Buffer | null {
  const target = containedPath(root, relativePath, botId);
  if (target === null || !realInside(contentBase(root, botId), target)) {
    return null;
  }
  let fd: number;
  try {
    fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stats = fstatSync(fd);
    return stats.isFile() && stats.size <= maxBytes ? readFileSync(fd) : null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

export function deleteContainedFile(root: string, relativePath: string, botId?: string): boolean {
  const target = containedPath(root, relativePath, botId);
  if (target === null || !realInside(contentBase(root, botId), target)) {
    return false;
  }
  try {
    if (!statSync(target).isFile()) {
      return false;
    }
  } catch {
    return false;
  }
  rmSync(target);
  return true;
}

export function removeBotFolder(root: string, botId: string): void {
  if (!botIdPattern.test(botId)) {
    return;
  }
  const base = path.resolve(root);
  const target = path.resolve(base, botId);
  if (path.dirname(target) !== base) {
    return;
  }
  const stats = lstatSync(target, { throwIfNoEntry: false });
  if (stats === undefined) {
    return;
  }
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    rmSync(target, { force: true });
    return;
  }
  if (realInside(base, target)) {
    try {
      rmSync(target, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') {
        throw error;
      }
      rmSync(target, { recursive: true, force: true });
    }
  }
}

function existingAncestor(target: string, base: string): string {
  let folder = path.dirname(target);
  while (folder.length > base.length && !existsSync(folder)) {
    folder = path.dirname(folder);
  }
  return path.join(folder, path.basename(target));
}

function contentBase(root: string, botId?: string): string {
  return path.resolve(root, botId ?? '');
}

function realInside(base: string, target: string): boolean {
  try {
    if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
      return false;
    }
    const realBase = realpathSync(base);
    const realFolder = realpathSync(path.dirname(target));
    return realFolder === realBase || realFolder.startsWith(`${realBase}${path.sep}`);
  } catch {
    return false;
  }
}

export function containedFileExists(root: string, relativePath: string, botId?: string): boolean {
  const target = containedPath(root, relativePath, botId);
  if (target === null || !realInside(contentBase(root, botId), target)) {
    return false;
  }
  try {
    return statSync(target).isFile();
  } catch {
    return false;
  }
}

const skippedWorkspaceFolders = new Set(['node_modules', '.git']);

export async function sharedAttachmentPath(
  root: string,
  name: string,
  entryLimit = 10_000,
): Promise<{ path: string } | { issue: 'ambiguous' | 'incomplete' }> {
  const exact = { path: name };
  const target = containedPath(root, name);
  if (!target || name.includes('/') || name.startsWith('.')) return exact;
  try {
    if (lstatSync(target, { throwIfNoEntry: false })) return exact;
    const base = await realpath(root);
    const folders = [base];
    let match: string | undefined;
    let remaining = entryLimit;
    for (const folder of folders) {
      if ((await realpath(folder)) !== folder) return { issue: 'incomplete' };
      for await (const entry of await opendir(folder)) {
        if (--remaining < 0) return { issue: 'incomplete' };
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        if (entry.isDirectory() && !skippedWorkspaceFolders.has(entry.name)) {
          folders.push(path.join(folder, entry.name));
        } else if (entry.isFile() && entry.name === name) {
          if (folder === base) return exact;
          if (match !== undefined) return { issue: 'ambiguous' };
          match = relativePath(base, path.join(folder, entry.name));
        }
      }
    }
    return { path: match ?? name };
  } catch {
    return { issue: 'incomplete' };
  }
}

export const workspaceFileLimit = 1000;

export type WorkspaceFile = { path: string; bytes: number };

export type WorkspaceListing = { files: WorkspaceFile[]; truncated: boolean };

export async function listContainedFilesAsync(
  root: string,
  botId?: string,
  limit = workspaceFileLimit,
): Promise<WorkspaceListing> {
  const base = workspaceBase(root, botId);
  if (base === null) {
    return { files: [], truncated: false };
  }
  const found = await listing(base, limit + 1, async (folder) => {
    try {
      const entries = await readdir(folder, { withFileTypes: true });
      const files: WorkspaceFile[] = [];
      const folders: string[] = [];
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!skippedWorkspaceFolders.has(entry.name)) {
            folders.push(path.join(folder, entry.name));
          }
          continue;
        }
        if (!entry.isFile()) {
          continue;
        }
        const full = path.join(folder, entry.name);
        try {
          files.push({ path: full, bytes: (await stat(full)).size });
        } catch {
          // A file that vanished between the listing and its size is not listed.
        }
      }
      return { files, folders };
    } catch {
      return { files: [], folders: [] };
    }
  });
  return { files: found.slice(0, limit), truncated: found.length > limit };
}

export function listContainedFiles(
  root: string,
  botId?: string,
  limit = workspaceFileLimit,
): WorkspaceFile[] {
  const base = workspaceBase(root, botId);
  return base === null ? [] : listingSync(base, limit);
}

function workspaceBase(root: string, botId?: string): string | null {
  if (botId !== undefined && !botIdPattern.test(botId)) {
    return null;
  }
  return path.resolve(root, botId ?? '');
}

function listing(
  base: string,
  ceiling: number,
  read: (
    folder: string,
  ) => Promise<{ files: { path: string; bytes: number }[]; folders: string[] }>,
): Promise<WorkspaceFile[]> {
  return (async () => {
    const found: WorkspaceFile[] = [];
    let queue = [base];
    while (queue.length > 0 && found.length < ceiling) {
      const next: string[] = [];
      for (const folder of queue) {
        const { files, folders } = await read(folder);
        for (const file of files) {
          if (found.length >= ceiling) {
            break;
          }
          found.push({ path: relativePath(base, file.path), bytes: file.bytes });
        }
        next.push(...folders);
        if (found.length >= ceiling) {
          break;
        }
      }
      queue = next;
    }
    return byPath(found);
  })();
}

function listingSync(base: string, limit: number): WorkspaceFile[] {
  const found: WorkspaceFile[] = [];
  let queue = [base];
  while (queue.length > 0 && found.length < limit) {
    const next: string[] = [];
    for (const folder of queue) {
      let entries;
      try {
        entries = readdirSync(folder, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!skippedWorkspaceFolders.has(entry.name)) {
            next.push(path.join(folder, entry.name));
          }
          continue;
        }
        if (!entry.isFile() || found.length >= limit) {
          continue;
        }
        const full = path.join(folder, entry.name);
        try {
          found.push({ path: relativePath(base, full), bytes: statSync(full).size });
        } catch {
          // A file that vanished between the listing and its size is not listed.
        }
      }
      if (found.length >= limit) {
        break;
      }
    }
    queue = next;
  }
  return byPath(found);
}

function relativePath(base: string, full: string): string {
  return path.relative(base, full).split(path.sep).join('/');
}

function byPath(files: WorkspaceFile[]): WorkspaceFile[] {
  return files.sort((left, right) => left.path.localeCompare(right.path));
}
