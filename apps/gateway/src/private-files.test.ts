import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { protectDataFiles } from './private-files.js';
import { openBotStore } from './store.js';

const roots: string[] = [];
const modeOf = (file: string): number => statSync(file).mode & 0o777;

function root(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'fauve-private-'));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of roots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe.skipIf(process.platform === 'win32')('the data folder and the database', () => {
  it('starts private, with the files SQLite adds beside the database', () => {
    const dataDir = path.join(root(), 'nested', 'data');
    const dbPath = path.join(dataDir, 'fauve.sqlite');
    const notes: string[] = [];
    protectDataFiles({ dataDir, dbPath, note: (line) => notes.push(line) });
    const store = openBotStore(dbPath);
    store.createBot({ id: crypto.randomUUID(), name: 'Nimbus', createdAt: '2026-12-22T10:00:00Z' });
    expect(modeOf(dataDir)).toBe(0o700);
    expect(['', '-wal', '-shm'].map((suffix) => modeOf(`${dbPath}${suffix}`))).toEqual([
      0o600, 0o600, 0o600,
    ]);
    expect(notes).toEqual([]);
    store.close();
  });

  it('closes an existing install to other users and keeps its rows', () => {
    const dataDir = path.join(root(), 'data');
    const dbPath = path.join(dataDir, 'fauve.sqlite');
    mkdirSync(dataDir);
    const before = openBotStore(dbPath);
    before.createBot({
      id: crypto.randomUUID(),
      name: 'Nimbus',
      createdAt: '2026-12-22T10:00:00Z',
    });
    before.close();
    chmodSync(dataDir, 0o755);
    chmodSync(dbPath, 0o644);
    const notes: string[] = [];
    protectDataFiles({ dataDir, dbPath, note: (line) => notes.push(line) });
    expect([modeOf(dataDir), modeOf(dbPath)]).toEqual([0o700, 0o600]);
    expect(notes).toHaveLength(2);
    const after = openBotStore(dbPath);
    expect(after.listBots().map((bot) => bot.name)).toEqual(['Nimbus']);
    after.close();
  });

  it('leaves the mode of a home folder alone when it holds the database', () => {
    const home = root();
    chmodSync(home, 0o755);
    const dbPath = path.join(home, 'fauve.sqlite');
    writeFileSync(dbPath, '', { mode: 0o644 });
    protectDataFiles({ dataDir: home, dbPath, note: () => undefined, home });
    expect([modeOf(home), modeOf(dbPath)]).toEqual([0o755, 0o600]);
  });

  it('only creates the folder on Windows', () => {
    const dataDir = path.join(root(), 'data');
    const dbPath = path.join(dataDir, 'fauve.sqlite');
    protectDataFiles({ dataDir, dbPath, note: () => undefined, platform: 'win32' });
    expect([existsSync(dataDir), existsSync(dbPath)]).toEqual([true, false]);
  });
});

it.skipIf(process.platform === 'win32')(
  'preserves a home accessed through a directory link',
  () => {
    const home = root();
    chmodSync(home, 0o755);
    const dataDir = path.join(root(), 'alias');
    symlinkSync(home, dataDir);
    const dbPath = path.join(dataDir, 'fauve.sqlite');
    protectDataFiles({ dataDir, dbPath, note: () => undefined, home });
    expect(modeOf(home)).toBe(0o755);
    expect(modeOf(dbPath)).toBe(0o600);
  },
);
it.skipIf(process.platform === 'win32')('does not chmod a linked sidecar target', () => {
  const dataDir = root();
  const dbPath = path.join(dataDir, 'fauve.sqlite');
  const outside = path.join(root(), 'other');
  writeFileSync(outside, '');
  chmodSync(outside, 0o644);
  symlinkSync(outside, dbPath + '-wal');
  protectDataFiles({ dataDir, dbPath, note: () => undefined });
  expect(modeOf(outside)).toBe(0o644);
});
