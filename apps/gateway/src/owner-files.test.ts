import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatMessage } from '@fauve/shared';
import {
  chatOwnerFileMime,
  newAttachmentToken,
  ownerFileDiskName,
  readAttachmentBytes,
  storeChatOwnerFile,
} from './attachments.js';
import { ownerFiles, withFileNotes } from './chat-turn.js';
import { samplePng } from './computer.js';
import { removeContainedFolder } from './workspace.js';

const botId = '11111111-2222-4333-8444-555555555555';
const messageId = '66666666-7777-4888-8999-000000000000';
let dir = '';
afterEach(() => {
  if (dir.length > 0) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function setUp(): { attachments: string; workspace: string } {
  dir = mkdtempSync(path.join(tmpdir(), 'fauve-owner-unit-'));
  return { attachments: path.join(dir, 'attachments'), workspace: path.join(dir, 'workspace') };
}

function stored(root: string, name: string, mimeType: string, bytes: Buffer) {
  const file = storeChatOwnerFile({
    root,
    id: crypto.randomUUID(),
    token: newAttachmentToken(),
    name,
    mimeType,
    bytes,
  });
  if (file === null) {
    throw new Error('not stored');
  }
  return file;
}

function row(attachments: ChatMessage['attachments'], role: 'user' | 'assistant' = 'user') {
  return {
    id: messageId,
    botId,
    role,
    content: 'Read this',
    createdAt: new Date(0).toISOString(),
    sourceDeviceId: null,
    screenshotId: null,
    ...(attachments === undefined ? {} : { attachments }),
  } satisfies ChatMessage;
}

describe('owner files', () => {
  it('stores a file with its kind from its bytes and keeps the named type for the prompt', () => {
    const { attachments } = setUp();
    const text = stored(attachments, 'notes.md', 'text/markdown', Buffer.from('# Hi'));
    expect(text.kind).toBe('file');
    expect(chatOwnerFileMime(attachments, text.id, text.token)).toBe('text/markdown');
    expect(readAttachmentBytes(attachments, text.id, text.token)).toEqual(Buffer.from('# Hi'));
    const page = stored(attachments, 'r.html', 'text/html', Buffer.from('<p>x</p>'));
    expect(page.kind).toBe('html');
    const image = stored(attachments, 'x.bin', 'application/octet-stream', samplePng);
    expect(image.kind).toBe('image');
    expect(chatOwnerFileMime(attachments, image.id, image.token)).toBe('image/png');
    expect(
      storeChatOwnerFile({
        root: attachments,
        id: crypto.randomUUID(),
        token: newAttachmentToken(),
        name: 'empty',
        mimeType: 'text/plain',
        bytes: Buffer.alloc(0),
      }),
    ).toBeNull();
  });

  it('makes one plain file name of any name', () => {
    expect(ownerFileDiskName('report.pdf')).toBe('report.pdf');
    expect(ownerFileDiskName('Café résumé (1).docx')).toBe('Café résumé (1).docx');
    expect(ownerFileDiskName('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(ownerFileDiskName('.env')).toBe('env');
    expect(ownerFileDiskName('...')).toBe('file');
    expect(ownerFileDiskName('a:b|c*?"<>')).toBe('a_b_c_____');
    expect(ownerFileDiskName('🙂.txt')).toBe('_.txt');
  });

  it('copies the file into the workspace and names it in one line', () => {
    const { attachments, workspace } = setUp();
    const file = stored(attachments, 'data.csv', 'text/csv', Buffer.from('a,b\n1,2\n'));
    const out = ownerFiles(
      { workspaceRoot: workspace, attachmentsRoot: attachments },
      botId,
      row([file]),
    );
    const copy = path.join(path.resolve(workspace), botId, 'owner-files', messageId, 'data.csv');
    expect(readFileSync(copy, 'utf8')).toBe('a,b\n1,2\n');
    expect(out.notes).toEqual([
      `The owner attached the file "data.csv" (text/csv, 8 bytes). It is saved at ${copy}; read it with your own tools when the message needs it.`,
    ]);
    expect(out.images).toEqual([]);
    const [message] = withFileNotes([row([file])], messageId, out.notes);
    expect(message?.content).toBe(`Read this\n\n${out.notes[0]}`);
  });

  it('sends a real image as an image, and names a file it could not copy', () => {
    const { attachments, workspace } = setUp();
    const image = stored(attachments, 'shot.png', 'image/png', samplePng);
    expect(
      ownerFiles({ workspaceRoot: workspace, attachmentsRoot: attachments }, botId, row([image]))
        .images,
    ).toEqual([{ mimeType: 'image/png', data: samplePng.toString('base64') }]);
    mkdirSync(path.join(workspace, botId), { recursive: true });
    const outside = path.join(dir, 'outside');
    mkdirSync(outside);
    rmSync(path.join(workspace, botId, 'owner-files'), { recursive: true, force: true });
    symlinkSync(outside, path.join(workspace, botId, 'owner-files'));
    const blocked = ownerFiles(
      { workspaceRoot: workspace, attachmentsRoot: attachments },
      botId,
      row([image]),
    );
    expect(blocked.notes).toEqual([
      `The owner attached the file "shot.png" (image/png, ${samplePng.length} bytes), but it could not be put in your workspace.`,
    ]);
    expect(
      ownerFiles({ workspaceRoot: workspace, attachmentsRoot: attachments }, botId, {
        ...row([image], 'assistant'),
      }).notes,
    ).toEqual([]);
  });

  it('keeps a file above the model limit in the chat and the workspace, never inline (ADR 0224)', () => {
    const { attachments, workspace } = setUp();
    const megabyte = 1024 * 1024;
    const large = Buffer.concat([samplePng, Buffer.alloc(49 * megabyte - samplePng.length)]);
    const image = stored(attachments, 'poster.png', 'image/png', large);
    expect(image).toMatchObject({ kind: 'image', size: 49 * megabyte });
    const video = stored(attachments, 'demo.mp4', 'video/mp4', Buffer.alloc(49 * megabyte, 1));
    expect(video).toMatchObject({ kind: 'file', size: 49 * megabyte });
    const out = ownerFiles(
      { workspaceRoot: workspace, attachmentsRoot: attachments },
      botId,
      row([image, video]),
    );
    expect(out.images).toEqual([]);
    expect(out.notes).toHaveLength(2);
    expect(out.notes[0]).toContain('"poster.png" (image/png, 51380224 bytes). It is saved at');
    expect(out.notes[1]).toContain('"demo.mp4" (video/mp4, 51380224 bytes). It is saved at');
    expect(
      storeChatOwnerFile({
        root: attachments,
        id: crypto.randomUUID(),
        token: newAttachmentToken(),
        name: 'long.mp4',
        mimeType: 'video/mp4',
        bytes: Buffer.alloc(51 * megabyte),
      }),
    ).toBeNull();
  });

  it('removes a message folder, and never a path outside the golem', () => {
    const { workspace } = setUp();
    const folder = path.join(workspace, botId, 'owner-files', messageId);
    mkdirSync(folder, { recursive: true });
    removeContainedFolder(workspace, `owner-files/${messageId}`, botId);
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(path.join(workspace, botId, 'owner-files'))).toBe(true);
    mkdirSync(path.join(dir, 'keep'));
    removeContainedFolder(workspace, '../../keep', botId);
    expect(existsSync(path.join(dir, 'keep'))).toBe(true);
  });
});
