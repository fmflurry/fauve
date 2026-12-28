import { attachmentStream, parseAttachmentRequest, takeAttachments } from './model-context.js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  attachmentDisplayName,
  attachmentKind,
  attachmentPaths,
  attachFile,
  imageMime,
  newAttachmentToken,
  readAttachmentMeta,
  removeAttachment,
  servedAttachment,
} from './attachments.js';

const id = 'cccccccc-dddd-4eee-8fff-000000000000';
const attachmentXlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

async function roots(): Promise<{ store: string; source: string; dir: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-attachments-'));
  const store = path.join(dir, 'attachments');
  const source = path.join(dir, 'workspace');
  mkdirSync(path.join(source, 'reports'), { recursive: true });
  return { store, source, dir };
}

describe('attachments', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('copies a real image and keeps its name, kind, size, and mime', async () => {
    const { store, source, dir } = await roots();
    dirs.push(dir);
    mkdirSync(path.join(source, 'pictures'));
    writeFileSync(path.join(source, 'pictures', 'golem.png'), png);
    const token = newAttachmentToken();
    const outcome = attachFile({
      root: store,
      sourceRoot: source,
      botId: undefined,
      relativePath: 'pictures/golem.png',
      name: null,
      id,
      token,
    });
    expect(outcome).toEqual({
      ok: true,
      attachment: { id, token, name: 'golem.png', kind: 'image', size: png.length },
    });
    expect(readAttachmentMeta(store, id, token)).toEqual({
      name: 'golem.png',
      kind: 'image',
      mime: 'image/png',
    });
    expect(existsSync(attachmentPaths(store, id, token)?.file ?? '')).toBe(true);
  });

  it('refuses a picture whose bytes are not an image, and a file outside the source folder', async () => {
    const { store, source, dir } = await roots();
    dirs.push(dir);
    writeFileSync(path.join(source, 'fake.png'), '<html>hello</html>');
    expect(
      attachFile({
        root: store,
        sourceRoot: source,
        botId: undefined,
        relativePath: 'fake.png',
        name: null,
        id,
        token: newAttachmentToken(),
      }),
    ).toEqual({ ok: false, reason: 'not_image' });
    expect(
      attachFile({
        root: store,
        sourceRoot: source,
        botId: undefined,
        relativePath: '../outside.png',
        name: null,
        id,
        token: newAttachmentToken(),
      }),
    ).toEqual({ ok: false, reason: 'missing' });
  });

  it('keeps an HTML page self-contained as a page and anything else as a plain file', async () => {
    const { store, source, dir } = await roots();
    dirs.push(dir);
    writeFileSync(path.join(source, 'reports', 'compare.html'), '<h1>Hi</h1>');
    writeFileSync(path.join(source, 'reports', 'notes.txt'), 'hello');
    const html = attachFile({
      root: store,
      sourceRoot: source,
      botId: undefined,
      relativePath: 'reports/compare.html',
      name: 'Fauve vs OpenBot',
      id,
      token: newAttachmentToken(),
    });
    expect(html).toMatchObject({
      ok: true,
      attachment: { name: 'Fauve vs OpenBot', kind: 'html' },
    });
    const plain = attachFile({
      root: store,
      sourceRoot: source,
      botId: undefined,
      relativePath: 'reports/notes.txt',
      name: null,
      id: 'dddddddd-eeee-4fff-8000-111111111111',
      token: newAttachmentToken(),
    });
    expect(plain).toMatchObject({ ok: true, attachment: { kind: 'file', name: 'notes.txt' } });
  });

  it('keeps the type a plain file is served as, from its source path even under a label (ADR 0253)', async () => {
    const { store, source, dir } = await roots();
    dirs.push(dir);
    writeFileSync(path.join(source, 'reports', 'q3.pdf'), '%PDF-1.7');
    writeFileSync(path.join(source, 'reports', 'run.command'), 'echo hi');
    const token = newAttachmentToken();
    attachFile({
      root: store,
      sourceRoot: source,
      botId: undefined,
      relativePath: 'reports/q3.pdf',
      name: 'Quarterly report',
      id,
      token,
    });
    expect(readAttachmentMeta(store, id, token)).toEqual({
      name: 'Quarterly report',
      kind: 'file',
      mime: 'application/pdf',
    });
    const scriptId = 'dddddddd-eeee-4fff-8000-111111111111';
    const scriptToken = newAttachmentToken();
    attachFile({
      root: store,
      sourceRoot: source,
      botId: undefined,
      relativePath: 'reports/run.command',
      name: 'Notes.pdf',
      id: scriptId,
      token: scriptToken,
    });
    expect(readAttachmentMeta(store, scriptId, scriptToken)?.mime).toBe('application/octet-stream');
  });

  it('serves each kind with its type, a tab-safe disposition, and a name that keeps its extension', () => {
    expect(
      servedAttachment({ name: 'Quarterly report', kind: 'file', mime: 'application/pdf' }),
    ).toEqual({
      contentType: 'application/pdf',
      inline: true,
      fileName: 'Quarterly report.pdf',
    });
    expect(servedAttachment({ name: 'notes.md', kind: 'file', mime: 'text/markdown' })).toEqual({
      contentType: 'text/markdown; charset=utf-8',
      inline: true,
      fileName: 'notes.md',
    });
    expect(servedAttachment({ name: 'Budget', kind: 'file', mime: attachmentXlsx }).fileName).toBe(
      'Budget.xlsx',
    );
    expect(servedAttachment({ name: 'Budget', kind: 'file', mime: attachmentXlsx }).inline).toBe(
      false,
    );
    expect(
      servedAttachment({ name: 'setup.exe', kind: 'file', mime: 'application/octet-stream' }),
    ).toEqual({
      contentType: 'application/octet-stream',
      inline: false,
      fileName: 'setup.exe',
    });
    expect(servedAttachment({ name: 'Report', kind: 'html', mime: 'text/html' })).toEqual({
      contentType: 'text/html; charset=utf-8',
      inline: true,
      fileName: 'Report.html',
    });
    expect(servedAttachment({ name: 'page.htm', kind: 'html', mime: 'text/html' }).fileName).toBe(
      'page.htm',
    );
    expect(servedAttachment({ name: 'Chart', kind: 'image', mime: 'image/jpeg' }).fileName).toBe(
      'Chart.jpg',
    );
    expect(
      servedAttachment({ name: 'photo.JPEG', kind: 'image', mime: 'image/jpeg' }).fileName,
    ).toBe('photo.JPEG');
    expect(
      servedAttachment({ name: 'old.pdf', kind: 'file', mime: 'application/octet-stream' })
        .contentType,
    ).toBe('application/pdf');
  });

  it('refuses a sidecar that names a page type for a plain file', async () => {
    const { store, dir } = await roots();
    dirs.push(dir);
    const token = newAttachmentToken();
    const paths = attachmentPaths(store, id, token);
    if (paths === null) {
      throw new Error('no paths');
    }
    mkdirSync(store, { recursive: true });
    writeFileSync(paths.file, '<script>alert(1)</script>');
    writeFileSync(paths.meta, JSON.stringify({ name: 'x.pdf', kind: 'file', mime: 'text/html' }));
    expect(readAttachmentMeta(store, id, token)).toBeNull();
    writeFileSync(
      paths.meta,
      JSON.stringify({ name: 'x.pdf', kind: 'image', mime: 'application/pdf' }),
    );
    expect(readAttachmentMeta(store, id, token)).toBeNull();
  });

  it('attaches a 49 MB video a golem made and refuses a 51 MB one as missing or too large', async () => {
    const { store, source, dir } = await roots();
    dirs.push(dir);
    const megabyte = 1024 * 1024;
    writeFileSync(path.join(source, 'reports', 'demo.mp4'), Buffer.alloc(49 * megabyte, 1));
    writeFileSync(path.join(source, 'reports', 'long.mp4'), Buffer.alloc(51 * megabyte, 1));
    const fits = attachFile({
      root: store,
      sourceRoot: source,
      botId: undefined,
      relativePath: 'reports/demo.mp4',
      name: null,
      id,
      token: newAttachmentToken(),
    });
    expect(fits).toMatchObject({
      ok: true,
      attachment: { name: 'demo.mp4', kind: 'file', size: 49 * megabyte },
    });
    const over = attachFile({
      root: store,
      sourceRoot: source,
      botId: undefined,
      relativePath: 'reports/long.mp4',
      name: null,
      id: 'dddddddd-eeee-4fff-8000-111111111111',
      token: newAttachmentToken(),
    });
    expect(over).toEqual({ ok: false, reason: 'missing' });
  });

  it('refuses a FIFO in place of a file without blocking the gateway', async () => {
    const { store, source, dir } = await roots();
    dirs.push(dir);
    execFileSync('mkfifo', [path.join(source, 'pipe.png')]);
    const started = Date.now();
    expect(
      attachFile({
        root: store,
        sourceRoot: source,
        botId: undefined,
        relativePath: 'pipe.png',
        name: null,
        id,
        token: newAttachmentToken(),
      }),
    ).toEqual({ ok: false, reason: 'missing' });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('removes the file and its metadata, and refuses a token that is not the gateway shape', async () => {
    const { store, source, dir } = await roots();
    dirs.push(dir);
    writeFileSync(path.join(source, 'a.html'), '<p>x</p>');
    const token = newAttachmentToken();
    attachFile({
      root: store,
      sourceRoot: source,
      botId: undefined,
      relativePath: 'a.html',
      name: null,
      id,
      token,
    });
    expect(attachmentPaths(store, id, '../nope')).toBeNull();
    expect(readAttachmentMeta(store, id, 'not-a-token')).toBeNull();
    const meta = attachmentPaths(store, id, token)?.meta ?? '';
    writeFileSync(meta, JSON.stringify({ name: 'a.html', kind: 'image', mime: 'text/html' }));
    expect(readAttachmentMeta(store, id, token)).toBeNull();
    writeFileSync(meta, JSON.stringify({ name: 'a.html', kind: 'html', mime: 'text/html' }));
    expect(readAttachmentMeta(store, id, token)).toEqual({
      name: 'a.html',
      kind: 'html',
      mime: 'text/html',
    });
    removeAttachment(store, id, token);
    expect(readAttachmentMeta(store, id, token)).toBeNull();
    expect(existsSync(attachmentPaths(store, id, token)?.file ?? '')).toBe(false);
  });

  it('names kinds by extension and sniffs the five image types', () => {
    expect(attachmentKind('a/b.PNG')).toBe('image');
    expect(attachmentKind('a/b.htm')).toBe('html');
    expect(attachmentKind('a/b.pdf')).toBe('file');
    expect(imageMime(png)).toBe('image/png');
    expect(imageMime(Buffer.from([0xff, 0xd8, 0xff, 0]))).toBe('image/jpeg');
    expect(imageMime(Buffer.from('GIF89a'))).toBe('image/gif');
    expect(imageMime(Buffer.from('RIFF....WEBP', 'latin1'))).toBe('image/webp');
    expect(imageMime(Buffer.from('....ftypavif', 'latin1'))).toBe('image/avif');
    expect(imageMime(Buffer.from('<html>'))).toBeNull();
    expect(attachmentDisplayName('reports/compare.html', null)).toBe('compare.html');
    expect(attachmentDisplayName('reports/compare.html', '  A  page  ')).toBe('A page');
    expect(attachmentDisplayName('a.html', `${'a'.repeat(79)}😀`)).toBe('a'.repeat(79));
  });
});

it('hides even split markers and accepts only the current golem’s ACP workspace', () => {
  const stream = attachmentStream();
  const chunks = [
    'Files\n  AT',
    'TACH: {"path":"/acp/a/test.png"}\n',
    'ATTACH: {"path":"/acp/b/other.png"}\n',
    'More text.',
  ];
  expect(chunks.map((chunk) => stream(chunk)).join('')).toBe('Files\nMore text.');
  const result = takeAttachments(chunks.join(''));
  expect(result.reply).toBe('Files\nMore text.');
  expect(
    result.files.map((file) =>
      parseAttachmentRequest(file, { workspace: '/data/a', shared: null, acp: '/acp/a' }),
    ),
  ).toEqual([{ path: 'test.png', name: null, shared: false, acp: true }, null]);
});
