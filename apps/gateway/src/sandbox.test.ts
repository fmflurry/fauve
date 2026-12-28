import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeSandboxFile } from './sandbox.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

describe('sandbox write', () => {
  it('writes under the bot directory and refuses a path that escapes it', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'fauve-sandbox-'));
    const written = writeSandboxFile(root, botId, 'notes/hello.txt', 'hello fauve');
    expect(written).toEqual({ ok: true, bytes: 11 });
    const file = path.join(root, botId, 'notes', 'hello.txt');
    expect(await readFile(file, 'utf8')).toBe('hello fauve');
    expect(writeSandboxFile(root, botId, '../hello.txt', 'nope')).toEqual({
      ok: false,
      message: 'Path must stay inside the golem sandbox',
    });
    expect(writeSandboxFile(root, '../not-a-bot', 'hello.txt', 'nope')).toEqual({
      ok: false,
      message: 'Path must stay inside the golem sandbox',
    });
    await rm(root, { recursive: true, force: true });
  });
});
