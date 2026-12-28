import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  containedFileExists,
  deleteContainedFile,
  listContainedFiles,
  listContainedFilesAsync,
  readContainedFile,
  sharedAttachmentPath,
  writeContainedFile,
} from './workspace.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('workspace files', () => {
  it('writes a private file and a shared file, and lists them', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-workspace-'));
    dirs.push(dir);
    const workspace = path.join(dir, 'workspace');
    const shared = path.join(dir, 'shared');
    const wrote = writeContainedFile({
      root: workspace,
      botId,
      relativePath: 'notes/hello.txt',
      text: 'hello fauve',
      blocked: 'Path must stay inside the agent workspace',
    });
    const sharedWrote = writeContainedFile({
      root: shared,
      relativePath: 'notes/common.txt',
      text: 'shared',
      blocked: 'Path must stay inside shared files',
    });
    expect(wrote).toEqual({ ok: true, bytes: 11 });
    expect(sharedWrote).toEqual({ ok: true, bytes: 6 });
    expect(await readFile(path.join(workspace, botId, 'notes/hello.txt'), 'utf8')).toBe(
      'hello fauve',
    );
    expect(listContainedFiles(workspace, botId).map((file) => file.path)).toEqual([
      'notes/hello.txt',
    ]);
    expect(listContainedFiles(shared).map((file) => file.path)).toEqual(['notes/common.txt']);
  });

  it('rejects a path that leaves the root', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-workspace-'));
    dirs.push(dir);
    expect(
      writeContainedFile({
        root: dir,
        botId,
        relativePath: '../secret.txt',
        text: 'nope',
        blocked: 'Path must stay inside the agent workspace',
      }),
    ).toEqual({ ok: false, message: 'Path must stay inside the agent workspace' });
    expect(listContainedFiles(dir, 'not-a-bot')).toEqual([]);
  });
});

describe('a bounded workspace walk', () => {
  it('skips dependencies and version history, and lists the rest', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-workspace-'));
    dirs.push(dir);
    const workspace = path.join(dir, 'workspace');
    const write = (relativePath: string): void => {
      writeContainedFile({ root: workspace, botId, relativePath, text: 'x', blocked: 'no' });
    };
    write('notes/hello.txt');
    write('repo/src/app.ts');
    write('repo/node_modules/pkg/index.js');
    write('repo/.git/config');
    const listed = await listContainedFilesAsync(workspace, botId);
    expect(listed.files.map((file) => file.path)).toEqual(['notes/hello.txt', 'repo/src/app.ts']);
    expect(listed.truncated).toBe(false);
    expect(listContainedFiles(workspace, botId).map((file) => file.path)).toEqual([
      'notes/hello.txt',
      'repo/src/app.ts',
    ]);
  });

  it('stops at its cap and says only then that the list is cut', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-workspace-'));
    dirs.push(dir);
    const workspace = path.join(dir, 'workspace');
    for (const name of ['a.txt', 'b.txt', 'c.txt']) {
      writeContainedFile({ root: workspace, botId, relativePath: name, text: 'x', blocked: 'no' });
    }
    const cut = await listContainedFilesAsync(workspace, botId, 2);
    expect(cut).toEqual({
      files: [
        { path: 'a.txt', bytes: 1 },
        { path: 'b.txt', bytes: 1 },
      ],
      truncated: true,
    });
    const whole = await listContainedFilesAsync(workspace, botId, 3);
    expect(whole.files).toHaveLength(3);
    expect(whole.truncated).toBe(false);
  });

  it('tells whether one named file exists without walking the workspace', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-workspace-'));
    dirs.push(dir);
    const workspace = path.join(dir, 'workspace');
    writeContainedFile({
      root: workspace,
      botId,
      relativePath: 'notes/hello.txt',
      text: 'hello',
      blocked: 'no',
    });
    expect(containedFileExists(workspace, 'notes/hello.txt', botId)).toBe(true);
    expect(containedFileExists(workspace, 'notes/missing.txt', botId)).toBe(false);
    expect(containedFileExists(workspace, '../outside.txt', botId)).toBe(false);
  });
});

describe('contained files and symlinks', () => {
  it('refuses to read, write, or delete through a link that leads out of the root', async () => {
    const { mkdtemp, mkdir, symlink, writeFile, readFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const root = await mkdtemp(path.join(tmpdir(), 'fauve-links-'));
    const outside = await mkdtemp(path.join(tmpdir(), 'fauve-outside-'));
    await writeFile(path.join(outside, 'secret.txt'), 'secret');
    await mkdir(path.join(root, 'notes'), { recursive: true });
    await symlink(path.join(outside, 'secret.txt'), path.join(root, 'notes', 'link.txt'));
    await symlink(outside, path.join(root, 'away'));
    expect(readContainedFile(root, 'notes/link.txt')).toBeNull();
    expect(readContainedFile(root, 'away/secret.txt')).toBeNull();
    expect(deleteContainedFile(root, 'away/secret.txt')).toBe(false);
    expect(
      writeContainedFile({ root, relativePath: 'away/new.txt', text: 'x', blocked: 'no' }).ok,
    ).toBe(false);
    expect(await readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('secret');
    expect(
      writeContainedFile({ root, relativePath: 'away/sub/x.txt', text: 'x', blocked: 'no' }).ok,
    ).toBe(false);
    const { existsSync } = await import('node:fs');
    expect(existsSync(path.join(outside, 'sub'))).toBe(false);
    expect(
      writeContainedFile({ root, relativePath: 'ok.txt', text: 'fine', blocked: 'no' }).ok,
    ).toBe(true);
    expect(readContainedFile(root, 'ok.txt')).toBe('fine');
  });
});

describe('shared attachment lookup', () => {
  it('prefers an exact root entry and never guesses after an incomplete walk', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'fauve-shared-'));
    dirs.push(root);
    for (const dir of ['a', 'b']) {
      await mkdir(path.join(root, dir));
      await writeFile(path.join(root, dir, 'brief.mp3'), dir);
    }
    expect(await sharedAttachmentPath(root, 'brief.mp3', 3)).toEqual({ issue: 'incomplete' });
    await writeFile(path.join(root, 'brief.mp3'), 'root');
    expect(await sharedAttachmentPath(root, 'brief.mp3')).toEqual({ path: 'brief.mp3' });
  });

  it('skips links, hidden folders and dependencies, including a root link masking a namesake', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'fauve-shared-'));
    const outside = await mkdtemp(path.join(tmpdir(), 'fauve-outside-'));
    dirs.push(root, outside);
    await writeFile(path.join(outside, 'notes.txt'), 'private');
    await symlink(outside, path.join(root, 'away'));
    for (const dir of ['.hidden', 'node_modules', 'briefs']) {
      await mkdir(path.join(root, dir));
      await writeFile(path.join(root, dir, 'notes.txt'), dir);
    }
    await symlink(path.join(outside, 'notes.txt'), path.join(root, 'briefs', 'secret.txt'));
    expect(await sharedAttachmentPath(root, 'notes.txt')).toEqual({ path: 'briefs/notes.txt' });
    expect(await sharedAttachmentPath(root, 'secret.txt')).toEqual({ path: 'secret.txt' });
    await symlink(path.join(outside, 'notes.txt'), path.join(root, 'notes.txt'));
    expect(await sharedAttachmentPath(root, 'notes.txt')).toEqual({ path: 'notes.txt' });
    expect(readContainedFile(root, 'notes.txt')).toBeNull();
  });
});
