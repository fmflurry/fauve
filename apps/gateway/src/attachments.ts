import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  attachmentFileInline,
  attachmentFileExtension,
  attachmentFileMime,
  attachmentFileMimes,
  attachmentKinds,
  attachmentMaxBytes,
  attachmentNameMaxLength,
  type AttachmentKind,
  type MessageAttachment,
} from '@fauve/shared';
import { printable } from './printable.js';
import { readContainedBytes } from './workspace.js';

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^[0-9a-f]{32}$/;
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif']);
const htmlExtensions = new Set(['.html', '.htm']);
const imageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);
const attachmentMimes = new Set([
  ...imageMimes,
  'text/html',
  'application/octet-stream',
  ...attachmentFileMimes,
]);
const plainBytes = 'application/octet-stream';

export type AttachmentMeta = {
  readonly name: string;
  readonly kind: AttachmentKind;
  readonly mime: string;
};

export type AttachOutcome =
  | { readonly ok: true; readonly attachment: MessageAttachment }
  | { readonly ok: false; readonly reason: 'missing' | 'not_image' };

export function newAttachmentToken(): string {
  return randomBytes(16).toString('hex');
}

export function attachmentKind(relativePath: string): AttachmentKind {
  const extension = path.posix.extname(relativePath).toLowerCase();
  return imageExtensions.has(extension) ? 'image' : htmlExtensions.has(extension) ? 'html' : 'file';
}

export function imageMime(bytes: Buffer): string | null {
  const starts = (...signature: number[]): boolean =>
    bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return 'image/png';
  }
  if (starts(0xff, 0xd8, 0xff)) {
    return 'image/jpeg';
  }
  if (starts(0x47, 0x49, 0x46, 0x38)) {
    return 'image/gif';
  }
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF') {
    return bytes.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null;
  }
  if (bytes.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('latin1');
    return brand === 'avif' || brand === 'avis' ? 'image/avif' : null;
  }
  return null;
}

export function attachmentDisplayName(relativePath: string, given: string | null): string {
  const base = path.posix.basename(relativePath);
  const name = printable(given ?? base)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, attachmentNameMaxLength)
    .replace(/[\uD800-\uDBFF]$/u, '');
  return name.length > 0 ? name : 'file';
}

export function attachFile(input: {
  readonly root: string;
  readonly sourceRoot: string;
  readonly botId: string | undefined;
  readonly relativePath: string;
  readonly name: string | null;
  readonly id: string;
  readonly token: string;
}): AttachOutcome {
  const bytes = readContainedBytes(
    input.sourceRoot,
    input.relativePath,
    input.botId,
    attachmentMaxBytes,
  );
  if (bytes === null) {
    return { ok: false, reason: 'missing' };
  }
  const expected = attachmentKind(input.relativePath);
  const mime = imageMime(bytes);
  if (expected === 'image' && mime === null) {
    return { ok: false, reason: 'not_image' };
  }
  const kind: AttachmentKind = expected === 'image' ? 'image' : expected;
  const paths = attachmentPaths(input.root, input.id, input.token);
  if (paths === null) {
    return { ok: false, reason: 'missing' };
  }
  const meta: AttachmentMeta = {
    name: attachmentDisplayName(input.relativePath, input.name),
    kind,
    mime:
      kind === 'image'
        ? (mime ?? 'image/png')
        : kind === 'html'
          ? 'text/html'
          : (attachmentFileMime(input.relativePath) ?? plainBytes),
  };
  mkdirSync(path.dirname(paths.file), { recursive: true });
  writeFileSync(paths.file, bytes);
  writeFileSync(paths.meta, JSON.stringify(meta));
  return {
    ok: true,
    attachment: { id: input.id, token: input.token, name: meta.name, kind, size: bytes.length },
  };
}

export function storeChatOwnerFile(input: {
  readonly root: string;
  readonly id: string;
  readonly token: string;
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
}): MessageAttachment | null {
  if (input.bytes.length === 0 || input.bytes.length > attachmentMaxBytes) {
    return null;
  }
  const paths = attachmentPaths(input.root, input.id, input.token);
  if (paths === null) {
    return null;
  }
  const mime = imageMime(input.bytes);
  const kind: AttachmentKind =
    mime !== null ? 'image' : attachmentKind(input.name) === 'html' ? 'html' : 'file';
  const meta: AttachmentMeta = {
    name: attachmentDisplayName(input.name, null),
    kind,
    mime: mime ?? (kind === 'html' ? 'text/html' : (attachmentFileMime(input.name) ?? plainBytes)),
  };
  mkdirSync(path.dirname(paths.file), { recursive: true });
  writeFileSync(paths.file, input.bytes);
  writeFileSync(paths.meta, JSON.stringify({ ...meta, declared: input.mimeType }));
  return { id: input.id, token: input.token, name: meta.name, kind, size: input.bytes.length };
}

const declaredMimePattern = /^[\w.+-]+\/[\w.+-]+$/;

export function chatOwnerFileMime(root: string, id: string, token: string): string | null {
  const meta = readAttachmentMeta(root, id, token);
  const paths = attachmentPaths(root, id, token);
  if (meta === null || paths === null) {
    return null;
  }
  if (meta.kind === 'image') {
    return meta.mime;
  }
  try {
    const declared = (JSON.parse(readFileSync(paths.meta, 'utf8')) as Record<string, unknown>)[
      'declared'
    ];
    return typeof declared === 'string' &&
      declared.length <= 120 &&
      declaredMimePattern.test(declared)
      ? declared
      : meta.mime;
  } catch {
    return meta.mime;
  }
}

export function ownerFileDiskName(name: string): string {
  const safe = name
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} ._()+-]/gu, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .trim()
    .slice(0, attachmentNameMaxLength)
    .replace(/[\uD800-\uDBFF]$/u, '');
  return safe.length > 0 && safe !== '.' && safe !== '..' ? safe : 'file';
}

export function ownerFileDiskNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const safe = ownerFileDiskName(name);
    const dot = safe.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, ''];
    let unique = safe;
    for (let n = 2; taken.has(unique.toLowerCase()); n += 1) {
      unique = `${stem} (${n})${ext}`;
    }
    taken.add(unique.toLowerCase());
    return unique;
  });
}

export function linkAttachment(
  root: string,
  file: MessageAttachment,
  id: string,
): MessageAttachment | null {
  const token = newAttachmentToken();
  const from = attachmentPaths(root, file.id, file.token);
  const to = attachmentPaths(root, id, token);
  if (!from || !to) return null;
  try {
    linkSync(from.file, to.file);
    try {
      linkSync(from.meta, to.meta);
    } catch {
      rmSync(to.file, { force: true });
      return null;
    }
    return { ...file, id, token };
  } catch {
    return null;
  }
}

export function readAttachmentBytes(root: string, id: string, token: string): Buffer | null {
  const paths = attachmentPaths(root, id, token);
  if (paths === null) {
    return null;
  }
  let fd: number;
  try {
    fd = openSync(paths.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stats = fstatSync(fd);
    return stats.isFile() && stats.size <= attachmentMaxBytes ? readFileSync(fd) : null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

export function attachmentPaths(
  root: string,
  id: string,
  token: string,
): { file: string; meta: string } | null {
  if (!idPattern.test(id) || !tokenPattern.test(token)) {
    return null;
  }
  const base = path.resolve(root);
  const file = path.resolve(base, `${id}.${token}`);
  return file.startsWith(`${base}${path.sep}`) ? { file, meta: `${file}.json` } : null;
}

export function readAttachmentMeta(root: string, id: string, token: string): AttachmentMeta | null {
  const paths = attachmentPaths(root, id, token);
  if (paths === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(paths.meta, 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const value = parsed as Record<string, unknown>;
    const name = value['name'];
    const kind = value['kind'];
    const mime = value['mime'];
    if (
      typeof name !== 'string' ||
      name.length === 0 ||
      name.length > attachmentNameMaxLength ||
      typeof kind !== 'string' ||
      !(attachmentKinds as readonly string[]).includes(kind) ||
      typeof mime !== 'string' ||
      !attachmentMimes.has(mime)
    ) {
      return null;
    }
    const fits =
      kind === 'image'
        ? imageMimes.has(mime)
        : kind === 'html'
          ? mime === 'text/html'
          : mime === plainBytes || attachmentFileMimes.has(mime);
    return fits ? { name, kind: kind as AttachmentKind, mime } : null;
  } catch {
    return null;
  }
}

export type ServedAttachment = {
  readonly contentType: string;
  readonly inline: boolean;
  readonly fileName: string;
};

export function servedAttachment(meta: AttachmentMeta): ServedAttachment {
  const mime =
    meta.kind === 'file' && meta.mime === plainBytes
      ? (attachmentFileMime(meta.name) ?? plainBytes)
      : meta.mime;
  const text = mime.startsWith('text/') || mime === 'application/json';
  return {
    contentType: text ? `${mime}; charset=utf-8` : mime,
    inline: meta.kind !== 'file' || attachmentFileInline(mime),
    fileName: savedFileName(meta.name, meta.kind, mime),
  };
}

function savedFileName(name: string, kind: AttachmentKind, mime: string): string {
  const extension =
    kind === 'image'
      ? imageExtension[mime]?.slice(1)
      : kind === 'html'
        ? 'html'
        : (attachmentFileExtension(mime) ?? undefined);
  if (extension === undefined) {
    return name;
  }
  const own = path.extname(name).slice(1).toLowerCase();
  const same =
    own === extension ||
    (kind === 'image' && own === 'jpeg' && extension === 'jpg') ||
    (kind === 'html' && own === 'htm') ||
    (kind === 'file' && own !== '' && attachmentFileMime(name) === mime);
  return same ? name : `${name}.${extension}`;
}

export function removeAttachment(root: string, id: string, token: string): void {
  const paths = attachmentPaths(root, id, token);
  if (paths === null) {
    return;
  }
  rmSync(paths.file, { force: true });
  rmSync(paths.meta, { force: true });
}

export type OwnerFile = {
  readonly id: string;
  readonly token: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
};

export type OwnerFileOutcome =
  | { readonly ok: true; readonly file: OwnerFile }
  | { readonly ok: false; readonly reason: 'empty' | 'too_large' | 'invalid' };

const mimePattern = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,40}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,57}$/;
const extensionPattern = /^\.[a-z0-9]{1,10}$/;
const imageExtension: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
};

export function ownerFileMime(declared: string | null, bytes: Buffer): string {
  const sniffed = imageMime(bytes);
  if (sniffed !== null) {
    return sniffed;
  }
  const given = (declared ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mimePattern.test(given) || imageMimes.has(given)) {
    return 'application/octet-stream';
  }
  return given;
}

function readableExtension(name: string, mime: string): string {
  const own = path.extname(name).toLowerCase();
  if (extensionPattern.test(own)) {
    return own;
  }
  return imageExtension[mime] ?? '';
}

export function ownerFilePath(root: string, file: OwnerFile): string | null {
  const paths = attachmentPaths(root, file.id, file.token);
  if (paths === null) {
    return null;
  }
  const extension = readableExtension(file.name, file.mime);
  return extension === '' ? paths.file : `${paths.file}.open${extension}`;
}

export function storeOwnerFile(input: {
  readonly root: string;
  readonly id: string;
  readonly token: string;
  readonly name: string;
  readonly declaredMime: string | null;
  readonly bytes: Buffer;
}): OwnerFileOutcome {
  if (input.bytes.length === 0) {
    return { ok: false, reason: 'empty' };
  }
  if (input.bytes.length > attachmentMaxBytes) {
    return { ok: false, reason: 'too_large' };
  }
  const paths = attachmentPaths(input.root, input.id, input.token);
  if (paths === null) {
    return { ok: false, reason: 'invalid' };
  }
  const name = attachmentDisplayName(input.name.length > 0 ? input.name : 'file', null);
  const mime = ownerFileMime(input.declaredMime, input.bytes);
  const image = imageMimes.has(mime);
  const meta: AttachmentMeta = {
    name,
    kind: image ? 'image' : 'file',
    mime: image ? mime : (attachmentFileMime(name) ?? plainBytes),
  };
  const file: OwnerFile = {
    id: input.id,
    token: input.token,
    name,
    mime,
    size: input.bytes.length,
  };
  mkdirSync(path.dirname(paths.file), { recursive: true });
  writeFileSync(paths.file, input.bytes);
  writeFileSync(paths.meta, JSON.stringify(meta));
  const readable = ownerFilePath(input.root, file);
  if (readable !== null && readable !== paths.file) {
    rmSync(readable, { force: true });
    try {
      linkSync(paths.file, readable);
    } catch {
      writeFileSync(readable, input.bytes);
    }
  }
  return { ok: true, file };
}

export function removeOwnerFile(root: string, file: OwnerFile): void {
  const readable = ownerFilePath(root, file);
  if (readable !== null) {
    rmSync(readable, { force: true });
  }
  removeAttachment(root, file.id, file.token);
}
