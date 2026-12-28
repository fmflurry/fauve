import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createBotsMcp, type BotsMcp } from './bots-mcp.js';
import { runBearerTurn } from './channel-run.js';
import type { ChatTurnDeps } from './chat-turn.js';
import type { ModelChunk, ModelProvider } from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-03T10:00:00.000Z';
const alice = 'aaaaaaaa-0000-4000-8000-000000000001';
const bob = 'aaaaaaaa-0000-4000-8000-000000000002';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(0, 9);
  const row = Buffer.alloc(1 + width, 0x80);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

type Tools = {
  call(name: string, args: Record<string, unknown>): Promise<string>;
};

type Script = (paths: Paths, tools: Tools) => AsyncIterable<ModelChunk>;

type Paths = { readonly shared: string; readonly workspace: string };

function provider(botsMcp: BotsMcp, scripts: Record<string, Script>, paths: Paths): ModelProvider {
  return {
    id: 'acp',
    async *complete(turn) {
      const route = turn.botsMcp?.url.split('/').at(-1);
      const tools: Tools = {
        call: async (name, args) => {
          const answer = (await botsMcp.answer(
            turn.botId ?? '',
            { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
            route,
          )) as { result: { content: { text: string }[] } };
          return answer.result.content[0]?.text ?? '';
        },
      };
      const script = scripts[turn.botId ?? ''];
      if (script === undefined) {
        yield 'ok';
        return;
      }
      yield* script(paths, tools);
    },
  };
}

async function setup(scripts: Record<string, Script>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-channel-files-'));
  dirs.push(dir);
  const shared = path.join(dir, 'shared');
  const workspace = path.join(dir, 'workspace');
  const attachments = path.join(dir, 'attachments');
  await mkdir(path.join(shared, 'show-me'), { recursive: true });
  await writeFile(path.join(shared, 'show-me', 'tall.png'), png(390, 4998));
  await writeFile(
    path.join(shared, 'show-me', 'page.html'),
    `<!doctype html><title>Show me</title><p>${'x'.repeat(17_000)}</p>`,
  );
  const store: BotStore = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: alice, name: 'Studio PO', createdAt: at });
  store.createBot({ id: bob, name: 'Bob', createdAt: at });
  const botsMcp = createBotsMcp('http://127.0.0.1:0');
  const deps: ChatTurnDeps = {
    store,
    provider: provider(botsMcp, scripts, { shared, workspace }),
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    botsMcp,
    acpRoot: path.join(dir, 'acp'),
    workspaceRoot: workspace,
    sharedRoot: shared,
    attachmentsRoot: attachments,
  };
  const created = store.createChannel(
    {
      id: 'c1',
      title: 'Show me',
      bearerId: alice,
      participants: [bob],
      boardId: null,
      cardId: null,
    },
    at,
  );
  expect(typeof created).toBe('object');
  const ownerId = crypto.randomUUID();
  const rowId = crypto.randomUUID();
  const opened = store.openChannelTurn(
    'c1',
    {
      id: ownerId,
      authorKind: 'owner',
      botId: null,
      authorName: 'Owner',
      role: 'owner',
      text: 'Show me',
      status: 'done',
    },
    rowId,
    at,
  );
  expect(typeof opened).toBe('object');
  const stored = (): string[] =>
    existsSync(attachments)
      ? [...new Set(readdirSync(attachments).map((name) => name.split('.')[0] ?? ''))].sort()
      : [];
  return { store, deps, rowId, ownerId, stored };
}

const attach = (value: Record<string, unknown>): string => `ATTACH: ${JSON.stringify(value)}`;

describe('files a golem attaches in a channel', () => {
  it('imports work from the agent folder before later prose, and explains refused paths', async () => {
    const { store, deps, rowId, ownerId } = await setup({
      [alice]: async function* (paths) {
        const folder = path.join(paths.workspace, '..', 'acp', alice);
        await mkdir(folder, { recursive: true });
        await writeFile(path.join(folder, 'result.txt'), 'here');
        yield [
          attach({ path: path.join(folder, 'result.txt') }),
          attach({ path: '/outside/report.pdf' }),
          'After.',
        ].join('\n');
      },
    });
    await runBearerTurn(deps, 'c1', rowId, ownerId);
    const row = store.getChannel('c1')?.messages.find((m) => m.id === rowId);
    expect(row?.text).toContain('After.');
    expect(row?.text).toContain('/outside/report.pdf');
    expect(row?.text).not.toContain('ATTACH:');
    expect(row?.attachments?.[0]?.name).toBe('result.txt');
    store.close();
  });
  it("keeps the bearer's files on its channel row, with a visible line for a bad one", async () => {
    const { store, deps, rowId, ownerId, stored } = await setup({
      [alice]: async function* (paths) {
        yield [
          'Here is the page and its capture.',
          attach({ path: 'show-me/tall.png', shared: true }),
          attach({ path: path.join(paths.shared, 'show-me', 'page.html') }),
          'ATTACH: show-me/tall.png',
        ].join('\n');
      },
    });
    await runBearerTurn(deps, 'c1', rowId, ownerId);

    const row = store.getChannel('c1')?.messages.find((message) => message.id === rowId);
    expect(row?.status).toBe('done');
    expect(row?.text).toBe('Here is the page and its capture.\n\nAttachment line was invalid.');
    expect(row?.text).not.toContain('ATTACH');
    expect(row?.attachments?.map((file) => [file.name, file.kind])).toEqual([
      ['tall.png', 'image'],
      ['page.html', 'html'],
    ]);
    expect(row?.attachments?.[0]?.size).toBeGreaterThan(0);
    expect(stored()).toEqual(row?.attachments?.map((file) => file.id).sort());
    const own = store.listMessages(alice);
    expect(own.some((message) => (message.attachments ?? []).length > 0)).toBe(false);
    expect(own.at(-1)?.content).toContain('Here is the page and its capture.');
  });

  it("keeps a delegate's files on the delegate's row, not on the bearer's", async () => {
    const { store, deps, rowId, ownerId, stored } = await setup({
      [alice]: async function* (_paths, tools) {
        await tools.call('delegate_channel', { bot: 'Bob', message: 'Capture the page' });
        yield 'Bob captured it.';
      },
      [bob]: async function* (paths) {
        yield [
          'Captured.',
          attach({ path: path.join(paths.shared, 'show-me', 'tall.png'), shared: true }),
          attach({ path: 'show-me/gone.png', shared: true }),
          'ATTACH: {"path":',
        ].join('\n');
      },
    });
    await runBearerTurn(deps, 'c1', rowId, ownerId);

    const messages = store.getChannel('c1')?.messages ?? [];
    const delegate = messages.find((message) => message.role === 'delegate');
    expect(delegate?.status).toBe('done');
    expect(delegate?.attachments?.map((file) => file.name)).toEqual(['tall.png']);
    expect(delegate?.text).toBe(
      [
        'Captured.',
        '"show-me/gone.png" is missing or over 50 MB; it was not attached.',
        'Attachment line was invalid.',
      ].join('\n\n'),
    );
    const bearer = messages.find((message) => message.id === rowId);
    expect(bearer?.text).toBe('Bob captured it.');
    expect(bearer?.attachments).toBeUndefined();
    expect(stored()).toEqual(delegate?.attachments?.map((file) => file.id).sort());
    for (const golem of [alice, bob]) {
      expect(
        store.listMessages(golem).some((message) => (message.attachments ?? []).length > 0),
      ).toBe(false);
    }
  });

  it('keeps the files of every message of a turn on one row, up to what one message holds', async () => {
    const { store, deps, rowId, ownerId, stored } = await setup({
      [alice]: async function* () {
        yield ['First.', attach({ path: 'tall.png', shared: true })].join('\n');
        yield { kind: 'status', text: 'Reading files' };
        yield [
          'Second.',
          attach({ path: 'show-me/page.html', shared: true }),
          attach({ path: 'show-me/tall.png', shared: true, name: 'again.png' }),
        ].join('\n');
        yield { kind: 'status', text: 'Reading files' };
        yield [
          'Third.',
          attach({ path: 'show-me/page.html', shared: true, name: 'more.html' }),
        ].join('\n');
      },
    });
    await runBearerTurn(deps, 'c1', rowId, ownerId);

    const row = store.getChannel('c1')?.messages.find((message) => message.id === rowId);
    expect(row?.attachments?.map((file) => file.name)).toEqual([
      'tall.png',
      'page.html',
      'again.png',
    ]);
    expect(row?.text).toBe(
      [
        'First.',
        'Second.',
        'Third.',
        'At most 3 files fit in one channel message; 1 was not attached.',
      ].join('\n\n'),
    );
    expect(stored()).toEqual(row?.attachments?.map((file) => file.id).sort());
  });

  it('drops the files of an answer the channel does not keep', async () => {
    const member = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const { store, deps, rowId, ownerId, stored } = await setup({
      async *[alice](paths) {
        await mkdir(path.join(paths.workspace, alice), { recursive: true });
        await writeFile(path.join(paths.workspace, alice, 'own.png'), png(4, 4));
        yield ['Here.', attach({ path: 'own.png' })].join('\n');
        store.createMember({ id: member, name: 'Ana', createdAt: at });
        store.updateMember(member, { golemIds: [alice] });
      },
    });
    await runBearerTurn(deps, 'c1', rowId, ownerId);
    const row = store.getChannel('c1')?.messages.find((message) => message.id === rowId);
    expect(row?.text).toBe(
      'The agent was shared with a member during the turn; its answer was not kept.',
    );
    expect(row?.attachments).toBeUndefined();
    expect(stored()).toEqual([]);
  });
});
